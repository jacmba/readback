#include "Wizard.h"

#include "core/FileIo.h"
#include "core/Manifest.h"
#include "core/MsfsDetect.h"
#include "engine/Engine.h"
#include "core/Text.h"
#include "engine/Platform.h"
#include "Imaging.h"
#include "resource.h"
#include "rb_version.h"

#include <commctrl.h>
#include <dwmapi.h>
#include <uxtheme.h>
#include <shobjidl.h>

#include <algorithm>
#include <cmath>
#include <memory>
#include <thread>
#include <vector>

namespace fs = std::filesystem;

namespace rbsetup::ui {

namespace {

const wchar_t* const kTitle = L"Readback Setup";
constexpr UINT WM_APP_PROGRESS = WM_APP + 1; // wParam: percent, lParam: std::wstring* (owned by the handler)
constexpr UINT WM_APP_DONE = WM_APP + 2;     // lParam: OperationResult* (owned by the handler)

std::wstring versionText() { return utf8ToWide(RB_VERSION_STR); }

// ---- folder picker ----

std::wstring browseForFolder(HWND owner, const std::wstring& initial)
{
    std::wstring result;
    IFileOpenDialog* dialog = nullptr;
    if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog)))) {
        return result;
    }
    DWORD options = 0;
    dialog->GetOptions(&options);
    dialog->SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
    if (!initial.empty()) {
        IShellItem* folder = nullptr;
        // the closest existing parent as the starting folder
        fs::path p(initial);
        std::error_code ec;
        while (!p.empty() && !fs::exists(p, ec) && p.has_parent_path() && p.parent_path() != p) {
            p = p.parent_path();
        }
        if (SUCCEEDED(SHCreateItemFromParsingName(p.c_str(), nullptr, IID_PPV_ARGS(&folder))) && folder) {
            dialog->SetFolder(folder);
            folder->Release();
        }
    }
    if (SUCCEEDED(dialog->Show(owner))) {
        IShellItem* item = nullptr;
        if (SUCCEEDED(dialog->GetResult(&item)) && item) {
            PWSTR path = nullptr;
            if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path)) && path) {
                result = path;
                CoTaskMemFree(path);
            }
            item->Release();
        }
    }
    dialog->Release();
    return result;
}

// ---- the wizard ----

enum Page { PageWelcome, PageOptions, PageProgress, PageFinish };

// brand colours
constexpr COLORREF kBg = RGB(0x0B, 0x0F, 0x14);
constexpr COLORREF kFooter = RGB(0x0E, 0x14, 0x1B);
constexpr COLORREF kPanel = RGB(0x15, 0x1C, 0x26);
constexpr COLORREF kBorder = RGB(0x2B, 0x36, 0x46);
constexpr COLORREF kCyan = RGB(0x22, 0xD3, 0xEE);        // uplink cyan: primary button, accents, focus
constexpr COLORREF kCyanHover = RGB(0x5A, 0xE0, 0xF3);
constexpr COLORREF kCyanPressed = RGB(0x14, 0xA8, 0xBE);
constexpr COLORREF kGreen = RGB(0x34, 0xD3, 0x99);       // downlink green: done, check marks
constexpr COLORREF kText = RGB(0xFF, 0xFF, 0xFF);
constexpr COLORREF kTextDim = RGB(0xC3, 0xCC, 0xD6);
constexpr COLORREF kTextMuted = RGB(0x8A, 0x96, 0xA5);
constexpr COLORREF kTextDisabled = RGB(0x56, 0x62, 0x70);

// logical size of the window (pixels at 96 dpi); everything is laid out in these units and scaled
constexpr int kClientW = 640;
constexpr int kClientH = 420;
constexpr int kHeaderH = 80;
constexpr int kFooterY = 364;
constexpr int kMargin = 24;
constexpr int kLeftPanelX = 36;
constexpr int kLeftPanelW = 290;

constexpr const wchar_t* kHoverProp = L"RBHover";

struct Wizard {
    HWND hwnd = nullptr;
    CommandLine cl;
    Payload payload;
    Page page = PageWelcome;
    bool installing = false;
    std::thread worker;
    std::vector<MsfsInstall> installs;
    int simSelection = 0; // index in installs, or installs.size() for "other"
    InstallOptions options;
    fs::path installedDir;
    UINT dpi = 96;
    bool preview = false; // /preview: off-screen, fixed DPI, no DPI messages
    int progress = 0;                    // percent, drawn by the owner-drawn IDC_PROGRESS
    bool manualShortcut = false;         // IDC_CHK_MANUAL
    bool manualInstalled = false;        // the package ships a user manual (IDC_CHK_MANUAL shown on the finish page)
    std::wstring bodyText;               // text of the welcome and finish pages
    std::wstring bodyPath;               // optional folder shown on one line (shortened in the middle) after bodyText
    std::wstring bodyTail;               // text after the folder
    RECT dirBox{}, commBox{};            // frames of the two edit controls (client pixels)

    // fonts, rebuilt on DPI changes
    HFONT font = nullptr;
    HFONT fontBold = nullptr;
    HFONT fontSmall = nullptr;
    HFONT fontSub = nullptr;
    HFONT fontHeader = nullptr;
    HFONT fontTitle = nullptr;
    HICON iconBig = nullptr;
    HICON iconSmall = nullptr;

    // brand images (decoded once) and their scaled versions for the current DPI
    Image imgBackground, imgBanner, imgLogo, imgJacinsoft;
    UINT imageDpi = 0;
    HBITMAP bmpBackground = nullptr;
    HBITMAP bmpBanner = nullptr;
    HBITMAP bmpLogoBig = nullptr;   // 64 logical px
    HBITMAP bmpLogoSmall = nullptr; // 44 logical px (header)
    HBITMAP bmpJacinsoft = nullptr; // 20 logical px
    HBITMAP bmpFade = nullptr;      // horizontal darkening over the photo
    HBRUSH brushBg = nullptr;
    HBRUSH brushPanel = nullptr;
};

int S(const Wizard& w, int v) { return MulDiv(v, static_cast<int>(w.dpi), 96); }
RECT scaledRectOf(const Wizard& w, int x, int y, int cx, int cy) { return RECT{S(w, x), S(w, y), S(w, x + cx), S(w, y + cy)}; }

const int kOptionsControls[] = {IDC_SIM_LABEL, IDC_SIM_COMBO, IDC_DIR_LABEL, IDC_DIR_EDIT, IDC_DIR_BROWSE, IDC_COMM_LABEL,
                                IDC_COMM_EDIT, IDC_COMM_BROWSE, IDC_DETECT_NOTE};
const int kProgressControls[] = {IDC_STEP_TEXT, IDC_PROGRESS};
const int kFinishControls[] = {IDC_CHK_MANUAL};

void showControls(HWND hwnd, const int* ids, size_t count, bool show)
{
    for (size_t i = 0; i < count; ++i) {
        ShowWindow(GetDlgItem(hwnd, ids[i]), show ? SW_SHOW : SW_HIDE);
    }
}

#define RB_SHOW(hwnd, arr, show) showControls(hwnd, arr, sizeof(arr) / sizeof(arr[0]), show)

bool isCheckId(int id)
{
    return id == IDC_CHK_MANUAL;
}
bool isPushId(int id)
{
    return id == IDC_NEXT || id == IDC_BACK || id == IDCANCEL || id == IDC_DIR_BROWSE || id == IDC_COMM_BROWSE;
}
bool& checkRef(Wizard& w, int) { return w.manualShortcut; }
bool isChecked(Wizard& w, int id) { return checkRef(w, id); }
void setChecked(Wizard& w, int id, bool on)
{
    checkRef(w, id) = on;
    InvalidateRect(GetDlgItem(w.hwnd, id), nullptr, FALSE);
}

void setProgress(Wizard& w, int percent)
{
    w.progress = std::clamp(percent, 0, 100);
    InvalidateRect(GetDlgItem(w.hwnd, IDC_PROGRESS), nullptr, FALSE);
    const RECT band = scaledRectOf(w, kMargin, 150, 592, 20);
    InvalidateRect(w.hwnd, &band, FALSE);
}

bool imagePage(const Wizard& w) { return w.page == PageWelcome || w.page == PageFinish; }

// ---- fonts, images, icons ----

HFONT makeFont(const Wizard& w, double px, int weight)
{
    LOGFONTW lf{};
    lf.lfHeight = -static_cast<LONG>(std::lround(px * w.dpi / 96.0));
    lf.lfWeight = weight;
    lf.lfCharSet = DEFAULT_CHARSET;
    lf.lfQuality = CLEARTYPE_QUALITY;
    wcscpy_s(lf.lfFaceName, L"Segoe UI");
    return CreateFontIndirectW(&lf);
}

void deleteObject(HGDIOBJ& o)
{
    if (o) {
        DeleteObject(o);
        o = nullptr;
    }
}

void applyFont(HWND hwnd, HFONT font)
{
    EnumChildWindows(
        hwnd,
        [](HWND child, LPARAM lp) -> BOOL {
            SendMessageW(child, WM_SETFONT, static_cast<WPARAM>(lp), TRUE);
            return TRUE;
        },
        reinterpret_cast<LPARAM>(font));
}

void createFonts(Wizard& w)
{
    for (HFONT* f : {&w.font, &w.fontBold, &w.fontSmall, &w.fontSub, &w.fontHeader, &w.fontTitle}) {
        if (*f) {
            DeleteObject(*f);
        }
    }
    w.font = makeFont(w, 12, FW_NORMAL);
    w.fontBold = makeFont(w, 12, FW_SEMIBOLD);
    w.fontSmall = makeFont(w, 11, FW_NORMAL);
    w.fontSub = makeFont(w, 15, FW_NORMAL);
    w.fontHeader = makeFont(w, 21, FW_SEMIBOLD);
    w.fontTitle = makeFont(w, 32, FW_SEMIBOLD);
    applyFont(w.hwnd, w.font);
    SendDlgItemMessageW(w.hwnd, IDC_SIM_COMBO, CB_SETITEMHEIGHT, static_cast<WPARAM>(-1), S(w, 20));
    SendDlgItemMessageW(w.hwnd, IDC_SIM_COMBO, CB_SETITEMHEIGHT, 0, S(w, 20));
}

void createIcons(Wizard& w)
{
    auto load = [&](int metric) {
        const int size = GetSystemMetricsForDpi(metric, w.dpi);
        return static_cast<HICON>(LoadImageW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(IDI_APP), IMAGE_ICON, size, size, LR_DEFAULTCOLOR));
    };
    HICON big = load(SM_CXICON);
    HICON smallIcon = load(SM_CXSMICON);
    HICON oldBig = w.iconBig;
    HICON oldSmall = w.iconSmall;
    w.iconBig = big;
    w.iconSmall = smallIcon;
    SendMessageW(w.hwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(big));
    SendMessageW(w.hwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(smallIcon));
    if (oldBig) {
        DestroyIcon(oldBig);
    }
    if (oldSmall) {
        DestroyIcon(oldSmall);
    }
}

HBITMAP makeFade(const Wizard& w)
{
    // 1 x 256 premultiplied pixels of the background colour, opaque on the left and transparent on the right
    (void)w;
    void* bits = nullptr;
    HBITMAP bmp = createDib(256, 1, &bits);
    if (!bmp) {
        return nullptr;
    }
    auto* px = static_cast<uint32_t*>(bits);
    for (int x = 0; x < 256; ++x) {
        const double t = x / 255.0;
        // solid dark over the text column, then a smooth fade into the photo
        const double f = t < 0.55 ? 0.0 : (t - 0.55) / 0.45;
        const double a = 0.9 * (1.0 - f * f * (3.0 - 2.0 * f)); // strongest at the left edge, gone by the end
        const uint32_t alpha = static_cast<uint32_t>(a * 255.0 + 0.5);
        const uint32_t r = 0x0B * alpha / 255;
        const uint32_t g = 0x0F * alpha / 255;
        const uint32_t b = 0x14 * alpha / 255;
        px[x] = (alpha << 24) | (r << 16) | (g << 8) | b;
    }
    return bmp;
}

void ensureImages(Wizard& w)
{
    if (w.imageDpi == w.dpi) {
        return;
    }
    for (HBITMAP* b : {&w.bmpBackground, &w.bmpBanner, &w.bmpLogoBig, &w.bmpLogoSmall, &w.bmpJacinsoft, &w.bmpFade}) {
        if (*b) {
            DeleteObject(*b);
            *b = nullptr;
        }
    }
    w.imageDpi = w.dpi;
    w.bmpBackground = w.imgBackground.scaled(S(w, kClientW), S(w, kClientH));
    w.bmpBanner = w.imgBanner.scaled(S(w, kClientW), S(w, kHeaderH));
    w.bmpLogoBig = w.imgLogo.scaled(S(w, 64), S(w, 64));
    w.bmpLogoSmall = w.imgLogo.scaled(S(w, 44), S(w, 44));
    w.bmpJacinsoft = w.imgJacinsoft.scaled(S(w, 20), S(w, 20));
    w.bmpFade = makeFade(w);
}

// ---- drawing ----

void alphaBlendBitmap(HDC dc, HBITMAP bmp, int x, int y, int cx, int cy, int srcW, int srcH, BYTE constantAlpha = 255)
{
    if (!bmp) {
        return;
    }
    HDC mem = CreateCompatibleDC(dc);
    HGDIOBJ old = SelectObject(mem, bmp);
    BLENDFUNCTION bf{AC_SRC_OVER, 0, constantAlpha, AC_SRC_ALPHA};
    AlphaBlend(dc, x, y, cx, cy, mem, 0, 0, srcW, srcH, bf);
    SelectObject(mem, old);
    DeleteDC(mem);
}

void drawBitmap(HDC dc, HBITMAP bmp, int x, int y)
{
    BITMAP bm{};
    if (bmp && GetObjectW(bmp, sizeof(bm), &bm)) {
        alphaBlendBitmap(dc, bmp, x, y, bm.bmWidth, bm.bmHeight, bm.bmWidth, bm.bmHeight);
    }
}

// Translucent rectangle of one colour (a 1 x 1 premultiplied pixel stretched by AlphaBlend).
void fillAlpha(HDC dc, const RECT& rc, COLORREF color, BYTE alpha)
{
    void* bits = nullptr;
    HBITMAP bmp = createDib(1, 1, &bits);
    if (!bmp) {
        return;
    }
    const uint32_t a = alpha;
    *static_cast<uint32_t*>(bits) = (a << 24) | ((GetRValue(color) * a / 255) << 16) | ((GetGValue(color) * a / 255) << 8) |
                                    (GetBValue(color) * a / 255);
    alphaBlendBitmap(dc, bmp, rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, 1, 1);
    DeleteObject(bmp);
}

void fillRect(HDC dc, const RECT& rc, COLORREF color)
{
    SetDCBrushColor(dc, color);
    FillRect(dc, &rc, static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
}

void roundBox(HDC dc, const RECT& rc, int radius, COLORREF fill, COLORREF border, int penWidth = 1)
{
    HBRUSH brush = CreateSolidBrush(fill);
    HPEN pen = CreatePen(PS_INSIDEFRAME, penWidth, border);
    HGDIOBJ oldBrush = SelectObject(dc, brush);
    HGDIOBJ oldPen = SelectObject(dc, pen);
    RoundRect(dc, rc.left, rc.top, rc.right, rc.bottom, radius, radius);
    SelectObject(dc, oldPen);
    SelectObject(dc, oldBrush);
    DeleteObject(pen);
    DeleteObject(brush);
}

void outlineBox(HDC dc, const RECT& rc, int radius, COLORREF border, int penWidth = 1)
{
    HPEN pen = CreatePen(PS_INSIDEFRAME, penWidth, border);
    HGDIOBJ oldBrush = SelectObject(dc, GetStockObject(NULL_BRUSH));
    HGDIOBJ oldPen = SelectObject(dc, pen);
    RoundRect(dc, rc.left, rc.top, rc.right, rc.bottom, radius, radius);
    SelectObject(dc, oldPen);
    SelectObject(dc, oldBrush);
    DeleteObject(pen);
}

int drawText(HDC dc, HFONT font, COLORREF color, const std::wstring& text, RECT rc, UINT format)
{
    HGDIOBJ old = SelectObject(dc, font);
    SetTextColor(dc, color);
    SetBkMode(dc, TRANSPARENT);
    const int h = DrawTextW(dc, text.c_str(), -1, &rc, format | DT_NOPREFIX);
    SelectObject(dc, old);
    return h;
}

RECT scaledRect(const Wizard& w, int x, int y, int cx, int cy) { return scaledRectOf(w, x, y, cx, cy); }

// Page background without text: photo (welcome, finish) or dark with the banner strip (options, progress), and the footer.
// Also used by the owner-drawn controls to paint what is behind them.
void paintBackground(Wizard& w, HDC dc)
{
    ensureImages(w);
    const RECT all{0, 0, S(w, kClientW), S(w, kClientH)};
    const RECT footer{0, S(w, kFooterY), all.right, all.bottom};
    if (imagePage(w)) {
        drawBitmap(dc, w.bmpBackground, 0, 0);
        // darken the left part so the white text reads on the photo
        alphaBlendBitmap(dc, w.bmpFade, 0, 0, S(w, 470), all.bottom, 256, 1);
        fillAlpha(dc, footer, kBg, 224);
    } else {
        fillRect(dc, all, kBg);
        drawBitmap(dc, w.bmpBanner, 0, 0);
        fillAlpha(dc, RECT{0, 0, all.right, S(w, kHeaderH)}, kBg, 150);
        fillRect(dc, RECT{0, S(w, kHeaderH) - S(w, 2), all.right, S(w, kHeaderH)}, kCyan);
        fillRect(dc, footer, kFooter);
    }
    fillRect(dc, RECT{0, footer.top, all.right, footer.top + std::max(1, S(w, 1))}, kBorder);
}

std::wstring pageSubtitle(const Wizard& w)
{
    switch (w.page) {
    case PageWelcome:
        return L"ACARS & CPDLC for every aircraft";
    case PageFinish:
        return L"Installation complete";
    case PageOptions:
        return L"Choose the simulator and the install folder";
    case PageProgress:
        return L"Please wait while the files are copied";
    }
    return {};
}

void paintDecor(Wizard& w, HDC dc)
{
    // footer: "by Jacinsoft"
    const int footerMid = S(w, (kFooterY + kClientH) / 2);
    drawBitmap(dc, w.bmpJacinsoft, S(w, kMargin), footerMid - S(w, 10));
    RECT by{S(w, kMargin + 28), footerMid - S(w, 12), S(w, 290), footerMid + S(w, 12)};
    drawText(dc, w.font, kTextMuted, L"by", by, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    by.left += S(w, 16);
    drawText(dc, w.fontBold, kText, L"Jacinsoft", by, DT_LEFT | DT_VCENTER | DT_SINGLELINE);

    if (imagePage(w)) {
        drawBitmap(dc, w.bmpLogoBig, S(w, kLeftPanelX), S(w, 24));
        drawText(dc, w.fontTitle, kText, L"Readback", scaledRect(w, kLeftPanelX, 92, kLeftPanelW, 42),
                 DT_LEFT | DT_TOP | DT_SINGLELINE);
        drawText(dc, w.fontSub, kTextDim, pageSubtitle(w), scaledRect(w, kLeftPanelX, 132, kLeftPanelW + 40, 22),
                 DT_LEFT | DT_TOP | DT_SINGLELINE);
        drawText(dc, w.fontSmall, kTextMuted, w.page == PageWelcome ? L"Setup \u00B7 version " + versionText() : L"Version " + versionText(),
                 scaledRect(w, kLeftPanelX, 158, kLeftPanelW, 18), DT_LEFT | DT_TOP | DT_SINGLELINE);
        fillRect(dc, scaledRect(w, kLeftPanelX, 186, 36, 3), kCyan);
        // body: the regular font, or the small one when the text does not fit
        const int top = 202;
        const int bottom = w.page == PageFinish && w.manualInstalled ? 326 : 354;
        const int width = kLeftPanelW;
        const RECT area = scaledRect(w, kLeftPanelX, top, width, bottom - top);
        const UINT flags = DT_LEFT | DT_TOP | DT_WORDBREAK;
        auto heightOf = [&](HFONT f, const std::wstring& t) {
            if (t.empty()) {
                return 0;
            }
            RECT calc = area;
            return static_cast<int>(drawText(dc, f, kTextDim, t, calc, flags | DT_CALCRECT));
        };
        auto lineOf = [&](HFONT f) { return heightOf(f, L"Ag"); };
        auto total = [&](HFONT f) {
            return heightOf(f, w.bodyText) + (w.bodyPath.empty() ? 0 : lineOf(f)) + heightOf(f, w.bodyTail);
        };
        HFONT chosen = total(w.font) > area.bottom - area.top ? w.fontSmall : w.font;
        RECT rc = area;
        rc.top += drawText(dc, chosen, kTextDim, w.bodyText, rc, flags);
        if (!w.bodyPath.empty()) {
            rc.top += drawText(dc, chosen, kText, w.bodyPath, rc, DT_LEFT | DT_TOP | DT_SINGLELINE | DT_PATH_ELLIPSIS);
        }
        drawText(dc, chosen, kTextDim, w.bodyTail, rc, flags);
        return;
    }

    // header strip
    drawBitmap(dc, w.bmpLogoSmall, S(w, kMargin), S(w, 17));
    const wchar_t* title = w.page == PageOptions ? L"Installation options" : L"Installing Readback";
    drawText(dc, w.fontHeader, kText, title, scaledRect(w, 84, 14, 520, 30), DT_LEFT | DT_TOP | DT_SINGLELINE);
    drawText(dc, w.fontSmall, kTextDim, pageSubtitle(w), scaledRect(w, 84, 46, 520, 18), DT_LEFT | DT_TOP | DT_SINGLELINE);

    if (w.page == PageOptions) {
        const HWND focus = GetFocus();
        const struct {
            const RECT* box;
            int id;
        } boxes[] = {{&w.dirBox, IDC_DIR_EDIT}, {&w.commBox, IDC_COMM_EDIT}};
        for (const auto& b : boxes) {
            const bool focused = focus && focus == GetDlgItem(w.hwnd, b.id);
            roundBox(dc, *b.box, S(w, 6), kPanel, focused ? kCyan : kBorder);
        }
        drawText(dc, w.fontSmall, kTextMuted, L"Close Microsoft Flight Simulator 2024 before you press Install.",
                 scaledRect(w, kMargin, 306, 592, 18), DT_LEFT | DT_TOP | DT_SINGLELINE);
    } else if (w.page == PageProgress) {
        drawText(dc, w.font, kTextDim, std::to_wstring(w.progress) + L"%", scaledRect(w, kMargin, 150, 592, 20),
                 DT_RIGHT | DT_TOP | DT_SINGLELINE);
        drawText(dc, w.fontSmall, kTextMuted, L"Please do not close this window.", scaledRect(w, kMargin, 206, 592, 18),
                 DT_LEFT | DT_TOP | DT_SINGLELINE);
    }
}

void paintAll(Wizard& w, HDC dc)
{
    paintBackground(w, dc);
    paintDecor(w, dc);
}

// background behind an owner-drawn control: the page painted with the control's origin
void paintControlBackground(Wizard& w, HDC dc, HWND control)
{
    RECT r;
    GetWindowRect(control, &r);
    MapWindowPoints(nullptr, w.hwnd, reinterpret_cast<POINT*>(&r), 2);
    const int saved = SaveDC(dc);
    SetViewportOrgEx(dc, -r.left, -r.top, nullptr);
    IntersectClipRect(dc, r.left, r.top, r.right, r.bottom);
    paintBackground(w, dc);
    RestoreDC(dc, saved);
}

std::wstring windowText(HWND h)
{
    const int len = GetWindowTextLengthW(h);
    std::wstring s(static_cast<size_t>(len) + 1, L'\0');
    GetWindowTextW(h, s.data(), len + 1);
    s.resize(static_cast<size_t>(len));
    return s;
}

void drawPushButton(Wizard& w, const DRAWITEMSTRUCT& di)
{
    paintControlBackground(w, di.hDC, di.hwndItem);
    const bool primary = di.CtlID == IDC_NEXT;
    const bool disabled = (di.itemState & ODS_DISABLED) != 0;
    const bool pressed = (di.itemState & ODS_SELECTED) != 0;
    const bool hover = GetPropW(di.hwndItem, kHoverProp) != nullptr;
    COLORREF fill;
    COLORREF border;
    COLORREF text = kText;
    if (disabled) {
        fill = kPanel;
        border = kBorder;
        text = kTextDisabled;
    } else if (primary) {
        fill = pressed ? kCyanPressed : (hover ? kCyanHover : kCyan);
        border = fill;
        text = kBg; // dark text on the cyan button
    } else {
        fill = pressed ? kBg : (hover ? RGB(0x24, 0x31, 0x42) : kPanel);
        border = hover || pressed ? kCyan : RGB(0x3A, 0x48, 0x5B);
    }
    RECT rc = di.rcItem;
    roundBox(di.hDC, rc, S(w, 6), fill, border);
    RECT tr = rc;
    if (pressed) {
        OffsetRect(&tr, 0, 1);
    }
    drawText(di.hDC, w.fontBold, text, windowText(di.hwndItem), tr, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    if ((di.itemState & ODS_FOCUS) && !(di.itemState & ODS_NOFOCUSRECT)) {
        RECT f = rc;
        InflateRect(&f, -S(w, 3), -S(w, 3));
        outlineBox(di.hDC, f, S(w, 4), primary ? kBg : kCyan);
    }
}

void drawProgress(Wizard& w, const DRAWITEMSTRUCT& di)
{
    paintControlBackground(w, di.hDC, di.hwndItem);
    RECT rc = di.rcItem;
    roundBox(di.hDC, rc, S(w, 8), kPanel, kPanel);
    RECT fill = rc;
    fill.right = rc.left + (rc.right - rc.left) * w.progress / 100;
    if (fill.right - fill.left >= S(w, 8)) {
        roundBox(di.hDC, fill, S(w, 8), w.progress >= 100 ? kGreen : kCyan, w.progress >= 100 ? kGreen : kCyan);
    }
}

void drawCheckBox(Wizard& w, const DRAWITEMSTRUCT& di)
{
    paintControlBackground(w, di.hDC, di.hwndItem);
    const bool disabled = (di.itemState & ODS_DISABLED) != 0;
    const bool on = isChecked(w, static_cast<int>(di.CtlID));
    const RECT rc = di.rcItem;
    const int box = S(w, 18);
    const int top = rc.top + (rc.bottom - rc.top - box) / 2;
    const RECT b{rc.left + S(w, 2), top, rc.left + S(w, 2) + box, top + box};
    if (disabled) {
        roundBox(di.hDC, b, S(w, 5), kPanel, kBorder);
    } else if (on) {
        roundBox(di.hDC, b, S(w, 5), kGreen, kGreen);
    } else {
        roundBox(di.hDC, b, S(w, 5), kPanel, RGB(0x6A, 0x78, 0x8A));
    }
    if (on && !disabled) {
        HPEN pen = CreatePen(PS_SOLID, std::max(2, S(w, 2)), kBg);
        HGDIOBJ old = SelectObject(di.hDC, pen);
        const int u = box;
        MoveToEx(di.hDC, b.left + u * 22 / 100, b.top + u * 53 / 100, nullptr);
        LineTo(di.hDC, b.left + u * 42 / 100, b.top + u * 72 / 100);
        LineTo(di.hDC, b.left + u * 78 / 100, b.top + u * 29 / 100);
        SelectObject(di.hDC, old);
        DeleteObject(pen);
    }
    RECT tr{b.right + S(w, 10), rc.top, rc.right, rc.bottom};
    drawText(di.hDC, w.font, disabled ? kTextDisabled : kText, windowText(di.hwndItem), tr, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    if ((di.itemState & ODS_FOCUS) && !(di.itemState & ODS_NOFOCUSRECT)) {
        RECT f = rc;
        InflateRect(&f, 0, -S(w, 1));
        outlineBox(di.hDC, f, S(w, 6), kCyan);
    }
}

LRESULT CALLBACK buttonSubclass(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp, UINT_PTR, DWORD_PTR)
{
    switch (msg) {
    case WM_MOUSEMOVE:
        if (!GetPropW(hwnd, kHoverProp)) {
            SetPropW(hwnd, kHoverProp, reinterpret_cast<HANDLE>(1));
            TRACKMOUSEEVENT tme{sizeof(tme), TME_LEAVE, hwnd, 0};
            TrackMouseEvent(&tme);
            InvalidateRect(hwnd, nullptr, FALSE);
        }
        break;
    case WM_MOUSELEAVE:
        RemovePropW(hwnd, kHoverProp);
        InvalidateRect(hwnd, nullptr, FALSE);
        break;
    case WM_NCDESTROY:
        RemovePropW(hwnd, kHoverProp);
        RemoveWindowSubclass(hwnd, buttonSubclass, 1);
        break;
    default:
        break;
    }
    return DefSubclassProc(hwnd, msg, wp, lp);
}

// ---- layout ----

void place(Wizard& w, int id, int x, int y, int cx, int cy)
{
    SetWindowPos(GetDlgItem(w.hwnd, id), nullptr, S(w, x), S(w, y), S(w, cx), S(w, cy), SWP_NOZORDER | SWP_NOACTIVATE);
}

// edit control inside a framed box of 28 logical pixels
void placeEdit(Wizard& w, int id, RECT& box, int x, int y, int cx)
{
    box = scaledRect(w, x, y, cx, 28);
    place(w, id, x + 10, y + 5, cx - 20, 18);
}

void layoutButtons(Wizard& w)
{
    const int y = kFooterY + 13;
    place(w, IDCANCEL, 520, y, 96, 30);
    place(w, IDC_NEXT, w.page == PageFinish ? 520 : 412, y, 96, 30);
    place(w, IDC_BACK, 304, y, 96, 30);
}

void layout(Wizard& w)
{
    place(w, IDC_SIM_LABEL, kMargin, 92, 592, 18);
    place(w, IDC_SIM_COMBO, kMargin, 110, 592, 28 + 150);
    place(w, IDC_DIR_LABEL, kMargin, 148, 592, 18);
    placeEdit(w, IDC_DIR_EDIT, w.dirBox, kMargin, 166, 488);
    place(w, IDC_DIR_BROWSE, kMargin + 498, 166, 94, 28);
    place(w, IDC_COMM_LABEL, kMargin, 204, 592, 18);
    placeEdit(w, IDC_COMM_EDIT, w.commBox, kMargin, 222, 488);
    place(w, IDC_COMM_BROWSE, kMargin + 498, 222, 94, 28);
    place(w, IDC_DETECT_NOTE, kMargin, 258, 592, 32);

    place(w, IDC_STEP_TEXT, kMargin, 150, 592, 20);
    place(w, IDC_PROGRESS, kMargin, 178, 592, 10);

    place(w, IDC_CHK_MANUAL, kLeftPanelX - 2, 332, kLeftPanelW + 40, 22);
    layoutButtons(w);
}

void resizeWindow(Wizard& w, const POINT* topLeft)
{
    RECT rc{0, 0, S(w, kClientW), S(w, kClientH)};
    const DWORD style = static_cast<DWORD>(GetWindowLongPtrW(w.hwnd, GWL_STYLE));
    const DWORD exStyle = static_cast<DWORD>(GetWindowLongPtrW(w.hwnd, GWL_EXSTYLE));
    AdjustWindowRectExForDpi(&rc, style, FALSE, exStyle, w.dpi);
    const int cx = rc.right - rc.left;
    const int cy = rc.bottom - rc.top;
    int x;
    int y;
    if (topLeft) {
        x = topLeft->x;
        y = topLeft->y;
    } else {
        // centred on the monitor under the cursor (or the primary one)
        POINT cursor{};
        GetCursorPos(&cursor);
        MONITORINFO mi{sizeof(mi)};
        GetMonitorInfoW(MonitorFromPoint(cursor, MONITOR_DEFAULTTOPRIMARY), &mi);
        x = mi.rcWork.left + ((mi.rcWork.right - mi.rcWork.left) - cx) / 2;
        y = mi.rcWork.top + ((mi.rcWork.bottom - mi.rcWork.top) - cy) / 2;
    }
    SetWindowPos(w.hwnd, nullptr, x, y, cx, cy, SWP_NOZORDER | SWP_NOACTIVATE);
}

void applyDpi(Wizard& w, const POINT* topLeft)
{
    createFonts(w);
    createIcons(w);
    resizeWindow(w, topLeft);
    layout(w);
    InvalidateRect(w.hwnd, nullptr, FALSE);
}

// ---- dark look of the native controls ----

void applyDarkTheme(Wizard& w)
{
    const BOOL dark = TRUE;
    DwmSetWindowAttribute(w.hwnd, 20 /*DWMWA_USE_IMMERSIVE_DARK_MODE*/, &dark, sizeof(dark));
    const COLORREF caption = kBg;
    DwmSetWindowAttribute(w.hwnd, 35 /*DWMWA_CAPTION_COLOR*/, &caption, sizeof(caption));
    const COLORREF border = kBg;
    DwmSetWindowAttribute(w.hwnd, 34 /*DWMWA_BORDER_COLOR*/, &border, sizeof(border));
    const COLORREF text = kText;
    DwmSetWindowAttribute(w.hwnd, 36 /*DWMWA_TEXT_COLOR*/, &text, sizeof(text));

    const HWND combo = GetDlgItem(w.hwnd, IDC_SIM_COMBO);
    SetWindowTheme(combo, L"DarkMode_CFD", L"Combobox");
    COMBOBOXINFO info{sizeof(info)};
    if (GetComboBoxInfo(combo, &info) && info.hwndList) {
        SetWindowTheme(info.hwndList, L"DarkMode_Explorer", nullptr);
    }
    for (const int id : {IDC_DIR_EDIT, IDC_COMM_EDIT}) {
        SendDlgItemMessageW(w.hwnd, id, EM_SETMARGINS, EC_LEFTMARGIN | EC_RIGHTMARGIN, 0);
    }
    for (const int id : {IDC_NEXT, IDC_BACK, IDCANCEL, IDC_DIR_BROWSE, IDC_COMM_BROWSE}) {
        SetWindowSubclass(GetDlgItem(w.hwnd, id), buttonSubclass, 1, 0);
    }
}

// ---- pages ----

void updateSimulatorControls(Wizard& w)
{
    const bool detected = w.simSelection < static_cast<int>(w.installs.size());
    if (detected) {
        const MsfsInstall& m = w.installs[static_cast<size_t>(w.simSelection)];
        SetDlgItemTextW(w.hwnd, IDC_COMM_EDIT, m.community.c_str());
        std::wstring note = L"Detected from " + m.userCfg.wstring();
        if (!m.communityFromUserCfg) {
            note += L" (InstalledPackagesPath not found: default Community folder)";
        }
        SetDlgItemTextW(w.hwnd, IDC_DETECT_NOTE, note.c_str());
    } else {
        SetDlgItemTextW(w.hwnd, IDC_DETECT_NOTE,
                        w.installs.empty() ? L"MSFS 2024 was not detected. Choose its Community folder with Browse."
                                           : L"Other: choose the Community folder with Browse.");
    }
}

void showPage(Wizard& w, Page page)
{
    w.page = page;
    RB_SHOW(w.hwnd, kOptionsControls, page == PageOptions);
    RB_SHOW(w.hwnd, kProgressControls, page == PageProgress);
    RB_SHOW(w.hwnd, kFinishControls, page == PageFinish);
    if (page == PageFinish && !w.manualInstalled) {
        ShowWindow(GetDlgItem(w.hwnd, IDC_CHK_MANUAL), SW_HIDE);
    }
    const HWND back = GetDlgItem(w.hwnd, IDC_BACK);
    const HWND next = GetDlgItem(w.hwnd, IDC_NEXT);
    const HWND cancel = GetDlgItem(w.hwnd, IDCANCEL);
    ShowWindow(back, page == PageOptions ? SW_SHOW : SW_HIDE);
    ShowWindow(cancel, page == PageFinish ? SW_HIDE : SW_SHOW);
    EnableWindow(next, page != PageProgress);
    EnableWindow(cancel, page != PageProgress);
    layoutButtons(w);
    switch (page) {
    case PageWelcome:
        SetWindowTextW(next, L"Next >");
        break;
    case PageOptions:
        SetWindowTextW(next, L"Install");
        break;
    case PageProgress:
        break;
    case PageFinish:
        SetWindowTextW(next, L"Finish");
        break;
    }
    RedrawWindow(w.hwnd, nullptr, nullptr, RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN);
    // focus: the primary action, or the first field
    if (!w.preview && page != PageProgress) {
        SetFocus(page == PageOptions ? GetDlgItem(w.hwnd, IDC_SIM_COMBO) : next);
    }
}

void setFinishText(Wizard& w, const OperationResult& r)
{
    w.bodyText = L"Readback " + versionText() + L" was installed in the Community folder:";
    w.bodyPath = w.options.communityDir.wstring();
    w.bodyTail = L"\r\n";
    for (const auto& x : r.warnings) {
        w.bodyTail += L"\u2022 Warning: " + x + L"\r\n";
    }
    w.bodyTail += L"Start Microsoft Flight Simulator 2024 and open Readback from the EFB.\r\n\r\n"
                  L"The uninstaller is in Windows Installed apps.";
}

std::wstring welcomeText()
{
    return L"This wizard installs Readback " + versionText() +
           L", an app of the native EFB of MSFS 2024 that gives every aircraft ACARS and CPDLC over the Hoppie and "
           L"SayIntentions networks. It is copied to the simulator's Community folder; no administrator rights needed.\r\n\r\n"
           L"If Readback is already installed, this setup updates it in place: you do not need to uninstall first.\r\n\r\n"
           L"Close Microsoft Flight Simulator 2024 before continuing.";
}

void startInstall(Wizard& w)
{
    InstallOptions o;
    o.version = versionText();
    o.installDir = fs::path(trimW(windowText(GetDlgItem(w.hwnd, IDC_DIR_EDIT))));
    const std::wstring community = trimW(windowText(GetDlgItem(w.hwnd, IDC_COMM_EDIT)));
    o.communityDir = fs::path(community);
    o.writeRegistry = !w.cl.noRegistry;
    o.selfExe = platform::currentExePath();
    w.options = o;

    showPage(w, PageProgress);
    SetDlgItemTextW(w.hwnd, IDC_STEP_TEXT, L"Starting...");
    setProgress(w, 0);
    w.installing = true;

    if (w.worker.joinable()) {
        w.worker.join();
    }
    const HWND hwnd = w.hwnd;
    const Payload* payload = &w.payload;
    w.worker = std::thread([hwnd, payload, o]() {
        auto result = std::make_unique<OperationResult>();
        try {
            *result = runInstall(payload->data, payload->size, o, [hwnd](int percent, const std::wstring& step) {
                PostMessageW(hwnd, WM_APP_PROGRESS, static_cast<WPARAM>(percent), reinterpret_cast<LPARAM>(new std::wstring(step)));
            });
        } catch (const std::exception& e) {
            result->ok = false;
            result->error = L"Unexpected error: " + utf8ToWide(e.what());
        } catch (...) {
            result->ok = false;
            result->error = L"Unexpected error.";
        }
        PostMessageW(hwnd, WM_APP_DONE, 0, reinterpret_cast<LPARAM>(result.release()));
    });
}

bool validateOptions(Wizard& w)
{
    const std::wstring dir = trimW(windowText(GetDlgItem(w.hwnd, IDC_DIR_EDIT)));
    if (dir.empty() || !fs::path(dir).is_absolute() || !fs::path(dir).has_relative_path()) {
        MessageBoxW(w.hwnd, L"Enter a full folder path for the installation, for example "
                            L"C:\\Users\\<you>\\AppData\\Local\\Programs\\Readback.",
                    kTitle, MB_OK | MB_ICONWARNING);
        return false;
    }
    const std::wstring community = trimW(windowText(GetDlgItem(w.hwnd, IDC_COMM_EDIT)));
    if (community.empty() || !fs::path(community).is_absolute()) {
        MessageBoxW(w.hwnd, L"Enter the full path of the MSFS 2024 Community folder (or use Browse).", kTitle, MB_OK | MB_ICONWARNING);
        return false;
    }
    std::error_code ec;
    if (!fs::is_directory(community, ec)) {
        const std::wstring q = L"The Community folder does not exist:\n" + community + L"\n\nCreate it?";
        if (MessageBoxW(w.hwnd, q.c_str(), kTitle, MB_YESNO | MB_ICONQUESTION) != IDYES) {
            return false;
        }
    }
    return true;
}

void onDone(Wizard& w, std::unique_ptr<OperationResult> result)
{
    if (w.worker.joinable()) {
        w.worker.join();
    }
    w.installing = false;
    if (result->ok) {
        w.installedDir = w.options.installDir;
        std::error_code ec;
        w.manualInstalled = fs::exists(w.installedDir / kManualFileName, ec);
        setFinishText(w, *result);
        setChecked(w, IDC_CHK_MANUAL, false);
        layout(w);
        showPage(w, PageFinish);
        return;
    }
    if (result->simulatorRunning) {
        const int answer = MessageBoxW(w.hwnd,
                                       L"Microsoft Flight Simulator 2024 is running.\n\nClose it so that the Readback package can "
                                       L"be updated, then press Retry.",
                                       kTitle, MB_RETRYCANCEL | MB_ICONWARNING);
        if (answer == IDRETRY) {
            startInstall(w);
            return;
        }
    } else {
        MessageBoxW(w.hwnd, result->error.c_str(), kTitle, MB_OK | MB_ICONERROR);
    }
    showPage(w, PageOptions);
}

void onNext(Wizard& w)
{
    switch (w.page) {
    case PageWelcome:
        showPage(w, PageOptions);
        break;
    case PageOptions:
        if (validateOptions(w)) {
            startInstall(w);
        }
        break;
    case PageFinish:
        if (w.manualInstalled && isChecked(w, IDC_CHK_MANUAL) && !w.installedDir.empty()) {
            const OperationResult r = addManualShortcut(w.installedDir, manualShortcutPath());
            if (!r.ok) {
                MessageBoxW(w.hwnd, (L"The shortcut to the user manual could not be created:\n" + r.error).c_str(), kTitle,
                            MB_OK | MB_ICONWARNING);
            }
        }
        EndDialog(w.hwnd, 0);
        break;
    case PageProgress:
        break;
    }
}

// Enter: presses the focused push button, otherwise the primary action of the page.
void onEnter(Wizard& w)
{
    const HWND focus = GetFocus();
    const int id = focus ? GetDlgCtrlID(focus) : 0;
    if (focus && id != IDC_NEXT && isPushId(id) && IsWindowEnabled(focus) && IsWindowVisible(focus)) {
        SendMessageW(focus, BM_CLICK, 0, 0);
        return;
    }
    if (IsWindowEnabled(GetDlgItem(w.hwnd, IDC_NEXT))) {
        onNext(w);
    }
}

void initDialog(Wizard& w)
{
    w.dpi = w.preview ? w.dpi : GetDpiForWindow(w.hwnd);
    w.brushBg = CreateSolidBrush(kBg);
    w.brushPanel = CreateSolidBrush(kPanel);
    w.imgBackground.loadResource(IDR_IMG_BACKGROUND);
    w.imgBanner.loadResource(IDR_IMG_BANNER);
    w.imgLogo.loadResource(IDR_IMG_LOGO);
    w.imgJacinsoft.loadResource(IDR_IMG_JACINSOFT);
    applyDarkTheme(w);
    w.bodyText = welcomeText();

    w.installs = detectMsfs(platform::knownFolder(platform::KnownFolder::LocalAppData),
                            platform::knownFolder(platform::KnownFolder::RoamingAppData));
    const HWND combo = GetDlgItem(w.hwnd, IDC_SIM_COMBO);
    for (const auto& m : w.installs) {
        const std::wstring label = L"MSFS 2024 - " + m.label + L" (" + m.dataDir.wstring() + L")";
        SendMessageW(combo, CB_ADDSTRING, 0, reinterpret_cast<LPARAM>(label.c_str()));
    }
    SendMessageW(combo, CB_ADDSTRING, 0, reinterpret_cast<LPARAM>(L"Other / not detected"));
    w.simSelection = 0;
    SendMessageW(combo, CB_SETCURSEL, 0, 0);

    SetDlgItemTextW(w.hwnd, IDC_DIR_EDIT, (w.cl.dir ? fs::path(*w.cl.dir) : defaultInstallDir()).c_str());
    updateSimulatorControls(w);
    if (w.cl.community) {
        SetDlgItemTextW(w.hwnd, IDC_COMM_EDIT, w.cl.community->c_str());
    }

    applyDpi(w, nullptr);
    showPage(w, PageWelcome);
}

INT_PTR CALLBACK dialogProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp)
{
    auto* w = reinterpret_cast<Wizard*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    switch (msg) {
    case WM_INITDIALOG:
        w = reinterpret_cast<Wizard*>(lp);
        w->hwnd = hwnd;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, lp);
        initDialog(*w);
        if (!w->preview) {
            SetFocus(GetDlgItem(hwnd, IDC_NEXT));
        }
        return FALSE; // focus set above
    case WM_ERASEBKGND:
        return TRUE;
    case WM_PAINT:
        if (w) {
            PAINTSTRUCT ps;
            HDC dc = BeginPaint(hwnd, &ps);
            RECT rc;
            GetClientRect(hwnd, &rc);
            HDC mem = CreateCompatibleDC(dc);
            HBITMAP bmp = CreateCompatibleBitmap(dc, rc.right, rc.bottom);
            HGDIOBJ old = SelectObject(mem, bmp);
            paintAll(*w, mem);
            BitBlt(dc, ps.rcPaint.left, ps.rcPaint.top, ps.rcPaint.right - ps.rcPaint.left, ps.rcPaint.bottom - ps.rcPaint.top, mem,
                   ps.rcPaint.left, ps.rcPaint.top, SRCCOPY);
            SelectObject(mem, old);
            DeleteObject(bmp);
            DeleteDC(mem);
            EndPaint(hwnd, &ps);
        }
        return TRUE;
    case WM_PRINTCLIENT:
        if (w) {
            paintAll(*w, reinterpret_cast<HDC>(wp));
        }
        return TRUE;
    case WM_DRAWITEM:
        if (w) {
            const auto* di = reinterpret_cast<const DRAWITEMSTRUCT*>(lp);
            if (di->CtlType == ODT_STATIC && di->CtlID == IDC_PROGRESS) {
                drawProgress(*w, *di);
                return TRUE;
            }
            if (di->CtlType == ODT_BUTTON) {
                if (isCheckId(static_cast<int>(di->CtlID))) {
                    drawCheckBox(*w, *di);
                } else {
                    drawPushButton(*w, *di);
                }
                return TRUE;
            }
        }
        break;
    case WM_CTLCOLORSTATIC:
        if (w) {
            HDC dc = reinterpret_cast<HDC>(wp);
            const int id = GetDlgCtrlID(reinterpret_cast<HWND>(lp));
            SetTextColor(dc, id == IDC_STEP_TEXT ? kText : (id == IDC_DETECT_NOTE ? kTextMuted : kTextDim));
            SetBkColor(dc, kBg);
            return reinterpret_cast<INT_PTR>(w->brushBg);
        }
        break;
    case WM_CTLCOLOREDIT:
    case WM_CTLCOLORLISTBOX:
        if (w) {
            HDC dc = reinterpret_cast<HDC>(wp);
            SetTextColor(dc, kText);
            SetBkColor(dc, kPanel);
            return reinterpret_cast<INT_PTR>(w->brushPanel);
        }
        break;
    case WM_COMMAND:
        if (!w) {
            break;
        }
        switch (LOWORD(wp)) {
        case IDC_NEXT: // also Enter (IDOK)
            onEnter(*w);
            return TRUE;
        case IDC_BACK:
            if (w->page == PageOptions) {
                showPage(*w, PageWelcome);
            }
            return TRUE;
        case IDCANCEL:
            if (!w->installing) {
                EndDialog(hwnd, 1);
            }
            return TRUE;
        case IDC_CHK_MANUAL:
            if (HIWORD(wp) == BN_CLICKED) {
                setChecked(*w, LOWORD(wp), !isChecked(*w, LOWORD(wp)));
            }
            return TRUE;
        case IDC_DIR_EDIT:
        case IDC_COMM_EDIT:
            if (HIWORD(wp) == EN_SETFOCUS || HIWORD(wp) == EN_KILLFOCUS) {
                InvalidateRect(hwnd, LOWORD(wp) == IDC_DIR_EDIT ? &w->dirBox : &w->commBox, FALSE);
            }
            return TRUE;
        case IDC_DIR_BROWSE: {
            const std::wstring p = browseForFolder(hwnd, windowText(GetDlgItem(hwnd, IDC_DIR_EDIT)));
            if (!p.empty()) {
                SetDlgItemTextW(hwnd, IDC_DIR_EDIT, p.c_str());
            }
            return TRUE;
        }
        case IDC_COMM_BROWSE: {
            const std::wstring p = browseForFolder(hwnd, windowText(GetDlgItem(hwnd, IDC_COMM_EDIT)));
            if (!p.empty()) {
                SetDlgItemTextW(hwnd, IDC_COMM_EDIT, p.c_str());
            }
            return TRUE;
        }
        case IDC_SIM_COMBO:
            if (HIWORD(wp) == CBN_SELCHANGE) {
                w->simSelection = static_cast<int>(SendDlgItemMessageW(hwnd, IDC_SIM_COMBO, CB_GETCURSEL, 0, 0));
                updateSimulatorControls(*w);
                return TRUE;
            }
            break;
        default:
            break;
        }
        break;
    case WM_APP_PROGRESS: {
        std::unique_ptr<std::wstring> step(reinterpret_cast<std::wstring*>(lp));
        if (w && w->installing) {
            setProgress(*w, static_cast<int>(wp));
            SetDlgItemTextW(hwnd, IDC_STEP_TEXT, step->c_str());
        }
        return TRUE;
    }
    case WM_APP_DONE:
        if (w) {
            onDone(*w, std::unique_ptr<OperationResult>(reinterpret_cast<OperationResult*>(lp)));
        } else {
            delete reinterpret_cast<OperationResult*>(lp);
        }
        return TRUE;
    case WM_DPICHANGED:
        if (w && !w->preview) {
            const RECT* r = reinterpret_cast<const RECT*>(lp);
            w->dpi = HIWORD(wp);
            const POINT topLeft{r->left, r->top};
            applyDpi(*w, &topLeft);
        }
        return TRUE;
    case WM_CLOSE:
        if (w && !w->installing) {
            EndDialog(hwnd, 1);
        }
        return TRUE;
    case WM_DESTROY:
        if (w) {
            for (HFONT* f : {&w->font, &w->fontBold, &w->fontSmall, &w->fontSub, &w->fontHeader, &w->fontTitle}) {
                HGDIOBJ o = *f;
                deleteObject(o);
                *f = nullptr;
            }
            for (HBITMAP* b : {&w->bmpBackground, &w->bmpBanner, &w->bmpLogoBig, &w->bmpLogoSmall, &w->bmpJacinsoft, &w->bmpFade}) {
                HGDIOBJ o = *b;
                deleteObject(o);
                *b = nullptr;
            }
            HGDIOBJ o = w->brushBg;
            deleteObject(o);
            o = w->brushPanel;
            deleteObject(o);
            w->brushBg = w->brushPanel = nullptr;
            // the icons stay owned by the window class cache until the process ends
            if (w->iconBig) {
                DestroyIcon(w->iconBig);
                w->iconBig = nullptr;
            }
            if (w->iconSmall) {
                DestroyIcon(w->iconSmall);
                w->iconSmall = nullptr;
            }
        }
        break;
    default:
        break;
    }
    return FALSE;
}

// ---- /preview: renders the pages off-screen into PNG files ----

void pumpMessages()
{
    MSG m;
    for (int round = 0; round < 3; ++round) {
        while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&m);
            DispatchMessageW(&m);
        }
        Sleep(30);
    }
}

// Renders the window with WM_PRINT (the window is off-screen, so DWM would hand back a stale surface) and keeps the
// client area.
bool captureWindow(HWND hwnd, const std::wstring& file, int width, int height)
{
    RECT wr;
    RECT cr;
    GetWindowRect(hwnd, &wr);
    GetClientRect(hwnd, &cr);
    cr.right = std::min<LONG>(cr.right, width);
    cr.bottom = std::min<LONG>(cr.bottom, height);
    POINT origin{0, 0};
    ClientToScreen(hwnd, &origin);
    void* bits = nullptr;
    void* clientBits = nullptr;
    HBITMAP full = createDib(wr.right - wr.left, wr.bottom - wr.top, &bits);
    HBITMAP client = createDib(cr.right, cr.bottom, &clientBits);
    if (!full || !client) {
        return false;
    }
    HDC screen = GetDC(nullptr);
    HDC memFull = CreateCompatibleDC(screen);
    HDC memClient = CreateCompatibleDC(screen);
    ReleaseDC(nullptr, screen);
    HGDIOBJ oldFull = SelectObject(memFull, full);
    HGDIOBJ oldClient = SelectObject(memClient, client);
    SendMessageW(hwnd, WM_PRINT, reinterpret_cast<WPARAM>(memFull), PRF_CLIENT | PRF_NONCLIENT | PRF_ERASEBKGND | PRF_CHILDREN);
    BitBlt(memClient, 0, 0, cr.right, cr.bottom, memFull, origin.x - wr.left, origin.y - wr.top, SRCCOPY);
    SelectObject(memFull, oldFull);
    SelectObject(memClient, oldClient);
    DeleteDC(memFull);
    DeleteDC(memClient);
    const bool saved = savePng(client, file);
    DeleteObject(full);
    DeleteObject(client);
    return saved;
}

} // namespace

int runPreview(HINSTANCE instance, const CommandLine& cl)
{
    std::error_code ec;
    const fs::path folder(*cl.preview);
    fs::create_directories(folder, ec);
    if (!fs::is_directory(folder, ec)) {
        return 1;
    }
    int failures = 0;
    for (const UINT dpi : {96u, 144u}) {
        auto wizard = std::make_unique<Wizard>();
        wizard->cl = cl;
        wizard->preview = true;
        wizard->dpi = dpi;
        // modeless and off-screen: nothing is installed and the user never sees it
        const HWND hwnd = CreateDialogParamW(instance, MAKEINTRESOURCEW(IDD_WIZARD), nullptr, dialogProc,
                                             reinterpret_cast<LPARAM>(wizard.get()));
        if (!hwnd) {
            return 1;
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, GetWindowLongPtrW(hwnd, GWL_EXSTYLE) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
        SetWindowPos(hwnd, nullptr, -20000, -20000, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        const std::wstring suffix = L"-" + std::to_wstring(dpi * 100 / 96) + L".png";
        auto shot = [&](const wchar_t* name) {
            pumpMessages();
            if (!captureWindow(hwnd, (folder / (std::wstring(name) + suffix)).wstring(), S(*wizard, kClientW), S(*wizard, kClientH))) {
                ++failures;
            }
        };
        Wizard& w = *wizard;
        showPage(w, PageWelcome);
        shot(L"1-welcome");
        showPage(w, PageOptions);
        shot(L"2-options");
        showPage(w, PageProgress);
        SetDlgItemTextW(hwnd, IDC_STEP_TEXT, L"Copying the Readback files");
        setProgress(w, 40);
        shot(L"3-progress");
        OperationResult fake;
        fake.ok = true;
        w.options.installDir = defaultInstallDir();
        w.options.communityDir = w.installs.empty() ? fs::path(L"C:\\MSFS 2024\\Community") : w.installs.front().community;
        w.manualInstalled = false; // the package ships no user manual yet
        setFinishText(w, fake);
        setChecked(w, IDC_CHK_MANUAL, false);
        layout(w);
        showPage(w, PageFinish);
        shot(L"4-finish");
        DestroyWindow(hwnd);
    }
    return failures == 0 ? 0 : 1;
}


Payload loadPayload(const CommandLine& cl)
{
    Payload p;
    if (cl.payload) {
        auto bytes = readFileBytes(fs::path(*cl.payload));
        if (!bytes) {
            p.error = L"Cannot read the payload " + *cl.payload;
            return p;
        }
        p.storage = std::move(*bytes);
        p.data = p.storage.data();
        p.size = p.storage.size();
        return p;
    }
    const HRSRC res = FindResourceW(nullptr, MAKEINTRESOURCEW(IDR_PAYLOAD), RT_RCDATA);
    if (!res) {
        p.error = L"This installer has no payload (development build).";
        return p;
    }
    const HGLOBAL loaded = LoadResource(nullptr, res);
    p.data = loaded ? LockResource(loaded) : nullptr;
    p.size = SizeofResource(nullptr, res);
    if (!p.data || p.size == 0) {
        p.data = nullptr;
        p.error = L"Cannot load the installer payload.";
    }
    return p;
}

fs::path defaultInstallDir()
{
    if (const auto location = platform::readInstallLocation()) {
        const fs::path p(*location);
        if (!p.empty() && p.has_relative_path()) {
            return p;
        }
    }
    return platform::knownFolder(platform::KnownFolder::LocalAppData) / L"Programs" / L"Readback";
}

fs::path manualShortcutPath()
{
    return platform::knownFolder(platform::KnownFolder::StartMenuPrograms) / L"Readback User Manual.lnk";
}

fs::path resolveUninstallDir(const CommandLine& cl)
{
    if (cl.dir) {
        return fs::path(*cl.dir);
    }
    const fs::path self = platform::currentExePath();
    std::error_code ec;
    if (fs::exists(self.parent_path() / kManifestFileName, ec)) {
        return self.parent_path();
    }
    if (const auto location = platform::readInstallLocation()) {
        return fs::path(*location);
    }
    return {};
}

int runWizard(HINSTANCE instance, const CommandLine& cl)
{
    auto wizard = std::make_unique<Wizard>();
    wizard->cl = cl;
    wizard->payload = loadPayload(cl);
    if (!wizard->payload.data) {
        MessageBoxW(nullptr, wizard->payload.error.c_str(), kTitle, MB_OK | MB_ICONERROR);
        return 2;
    }
    const INT_PTR result = DialogBoxParamW(instance, MAKEINTRESOURCEW(IDD_WIZARD), nullptr, dialogProc, reinterpret_cast<LPARAM>(wizard.get()));
    if (wizard->worker.joinable()) {
        wizard->worker.join();
    }
    if (result == -1) {
        MessageBoxW(nullptr, L"The installer window could not be created.", kTitle, MB_OK | MB_ICONERROR);
        return 1;
    }
    return static_cast<int>(result);
}

int runUninstallInteractive(const CommandLine& cl)
{
    const fs::path dir = resolveUninstallDir(cl);
    if (dir.empty()) {
        MessageBoxW(nullptr, L"Readback installation not found.", kTitle, MB_OK | MB_ICONERROR);
        return 1;
    }
    const std::wstring question = L"Remove Readback from this computer?\n\n" + dir.wstring() +
                                  L"\n\nThe Readback package is removed from the MSFS Community folder too.";
    if (MessageBoxW(nullptr, question.c_str(), L"Uninstall Readback", MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2) != IDYES) {
        return 1;
    }
    UninstallOptions o;
    o.installDir = dir;
    o.selfExe = platform::currentExePath();
    o.skipRegistry = cl.noRegistry;
    o.skipShortcut = cl.noShortcut;
    if (cl.community) {
        o.communityOverride = *cl.community;
    }
    OperationResult r;
    for (;;) {
        r = runUninstall(o);
        if (!r.ok && r.simulatorRunning) {
            if (MessageBoxW(nullptr, L"Microsoft Flight Simulator 2024 is running.\n\nClose it so that the Readback package can be removed, then press Retry.", L"Uninstall Readback",
                            MB_RETRYCANCEL | MB_ICONWARNING) == IDRETRY) {
                continue;
            }
            return 1;
        }
        break;
    }
    if (!r.ok) {
        MessageBoxW(nullptr, r.error.c_str(), L"Uninstall Readback", MB_OK | MB_ICONERROR);
        return 1;
    }
    std::wstring done = L"Readback was removed.";
    for (const auto& x : r.warnings) {
        done += L"\n\nWarning: " + x;
    }
    MessageBoxW(nullptr, done.c_str(), L"Uninstall Readback", MB_OK | MB_ICONINFORMATION);
    return 0;
}

} // namespace rbsetup::ui
