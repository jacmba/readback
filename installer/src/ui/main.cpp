// Entry point: silent mode (/S) or the wizard.
#include "Wizard.h"

#include "core/Args.h"
#include "core/Manifest.h"
#include "core/MsfsDetect.h"
#include "core/Text.h"
#include "engine/Engine.h"
#include "engine/Platform.h"
#include "rb_version.h"

#include <windows.h>

#include <objbase.h>
#include <commctrl.h>
#include <shellapi.h>

#include <fstream>
#include <vector>

namespace fs = std::filesystem;

namespace {

std::wstring versionText() { return rbsetup::utf8ToWide(RB_VERSION_STR); }

} // namespace

namespace {

class Log {
public:
    explicit Log(const rbsetup::CommandLine& cl)
    {
        fs::path path = cl.log ? fs::path(*cl.log) : rbsetup::platform::knownFolder(rbsetup::platform::KnownFolder::Temp) / L"ReadbackSetup.log";
        out_.open(path, std::ios::app);
    }
    void line(const std::wstring& text)
    {
        if (out_) {
            out_ << rbsetup::wideToUtf8(text) << "\r\n";
            out_.flush();
        }
    }

private:
    std::ofstream out_;
};

void logProgress(Log& log, int percent, const std::wstring& step)
{
    // one line per step, not per copied file
    if (step.rfind(L"Copying", 0) != 0 && step != L"Removing the files") {
        log.line(std::to_wstring(percent) + L"% " + step);
    }
}

int runSilentInstall(const rbsetup::CommandLine& cl, Log& log)
{
    using namespace rbsetup;
    const ui::Payload payload = ui::loadPayload(cl);
    if (!payload.data) {
        log.line(L"ERROR: " + payload.error);
        return 2;
    }
    InstallOptions o;
    o.version = versionText();
    o.installDir = cl.dir ? fs::path(*cl.dir) : ui::defaultInstallDir();
    o.selfExe = platform::currentExePath();
    o.writeRegistry = !cl.noRegistry;
    const auto installs = detectMsfs(platform::knownFolder(platform::KnownFolder::LocalAppData),
                                     platform::knownFolder(platform::KnownFolder::RoamingAppData));
    // an override replaces the detection
    if (cl.community) {
        o.communityDir = *cl.community;
    } else if (!installs.empty()) {
        o.communityDir = installs.front().community;
    } else {
        log.line(L"ERROR: MSFS 2024 was not detected: pass /community=<Community folder>.");
        return 1;
    }

    const OperationResult r = runInstall(payload.data, payload.size, o, [&log](int p, const std::wstring& step) {
        logProgress(log, p, step);
    });
    for (const auto& n : r.notes) {
        log.line(L"note: " + n);
    }
    for (const auto& w : r.warnings) {
        log.line(L"warning: " + w);
    }
    if (!r.ok) {
        log.line(L"ERROR: " + r.error);
        return r.simulatorRunning ? 3 : 1;
    }
    log.line(L"Installed in " + o.installDir.wstring());
    return 0;
}

int runSilentUninstall(const rbsetup::CommandLine& cl, Log& log)
{
    using namespace rbsetup;
    UninstallOptions o;
    o.installDir = ui::resolveUninstallDir(cl);
    o.selfExe = platform::currentExePath();
    o.skipRegistry = cl.noRegistry;
    o.skipShortcut = cl.noShortcut;
    if (cl.community) {
        o.communityOverride = *cl.community;
    }
    const OperationResult r = runUninstall(o, [&log](int p, const std::wstring& step) {
        logProgress(log, p, step);
    });
    for (const auto& n : r.notes) {
        log.line(L"note: " + n);
    }
    for (const auto& w : r.warnings) {
        log.line(L"warning: " + w);
    }
    if (!r.ok) {
        log.line(L"ERROR: " + r.error);
        return r.simulatorRunning ? 3 : 1;
    }
    log.line(L"Uninstalled from " + o.installDir.wstring());
    return 0;
}

std::vector<std::wstring> commandLineArguments()
{
    std::vector<std::wstring> args;
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            args.emplace_back(argv[i]);
        }
        LocalFree(argv);
    }
    return args;
}

} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int)
{
    using namespace rbsetup;
    try {
        const HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
        const bool coInit = SUCCEEDED(hr);
        INITCOMMONCONTROLSEX icc{sizeof(icc), ICC_PROGRESS_CLASS | ICC_STANDARD_CLASSES};
        InitCommonControlsEx(&icc);

        const CommandLine cl = parseCommandLine(commandLineArguments());
        const bool asUninstaller = cl.uninstall || iequals(platform::currentExePath().filename().wstring(), kUninstallExeName);
        int code = 0;
        if (cl.preview) {
            code = ui::runPreview(instance, cl);
        } else if (cl.silent) {
            Log log(cl);
            code = asUninstaller ? runSilentUninstall(cl, log) : runSilentInstall(cl, log);
        } else if (asUninstaller) {
            code = ui::runUninstallInteractive(cl);
        } else {
            code = ui::runWizard(instance, cl);
        }
        if (coInit) {
            CoUninitialize();
        }
        return code;
    } catch (const std::exception& e) {
        const std::wstring text = L"Unexpected error: " + utf8ToWide(e.what());
        MessageBoxW(nullptr, text.c_str(), L"Readback Setup", MB_OK | MB_ICONERROR);
        return 1;
    } catch (...) {
        MessageBoxW(nullptr, L"Unexpected error.", L"Readback Setup", MB_OK | MB_ICONERROR);
        return 1;
    }
}
