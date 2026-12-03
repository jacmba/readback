#include "engine/Platform.h"

#include "core/Text.h"

#include <windows.h>

#include <shlobj.h>
#include <shobjidl.h>
#include <tlhelp32.h>

#include <system_error>

namespace fs = std::filesystem;

namespace rbsetup::platform {

fs::path knownFolder(KnownFolder folder)
{
    if (folder == KnownFolder::Temp) {
        wchar_t buf[MAX_PATH + 2];
        const DWORD n = GetTempPathW(MAX_PATH + 2, buf);
        return n > 0 && n < MAX_PATH + 2 ? fs::path(std::wstring(buf, n)) : fs::path();
    }
    const KNOWNFOLDERID* id = &FOLDERID_LocalAppData;
    if (folder == KnownFolder::RoamingAppData) {
        id = &FOLDERID_RoamingAppData;
    } else if (folder == KnownFolder::StartMenuPrograms) {
        id = &FOLDERID_Programs;
    }
    PWSTR raw = nullptr;
    fs::path result;
    if (SUCCEEDED(SHGetKnownFolderPath(*id, KF_FLAG_DEFAULT, nullptr, &raw)) && raw) {
        result = raw;
    }
    CoTaskMemFree(raw);
    return result;
}

fs::path currentExePath()
{
    std::wstring buf(MAX_PATH, L'\0');
    for (;;) {
        const DWORD n = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
        if (n == 0) {
            return {};
        }
        if (n < buf.size()) {
            buf.resize(n);
            return fs::path(buf);
        }
        buf.resize(buf.size() * 2);
    }
}

bool isSimulatorRunning()
{
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) {
        return false;
    }
    bool running = false;
    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    for (BOOL ok = Process32FirstW(snap, &pe); ok && !running; ok = Process32NextW(snap, &pe)) {
        running = iequals(pe.szExeFile, L"FlightSimulator2024.exe");
    }
    CloseHandle(snap);
    return running;
}

bool createShortcut(const fs::path& link, const fs::path& target, const fs::path& workingDir,
                    const std::wstring& description, std::wstring* error, bool targetIcon)
{
    const HRESULT initHr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    const bool uninit = SUCCEEDED(initHr);
    bool ok = false;
    IShellLinkW* shellLink = nullptr;
    HRESULT hr = CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&shellLink));
    if (SUCCEEDED(hr)) {
        shellLink->SetPath(target.c_str());
        shellLink->SetWorkingDirectory(workingDir.c_str());
        shellLink->SetDescription(description.c_str());
        if (targetIcon) {
            shellLink->SetIconLocation(target.c_str(), 0);
        }
        IPersistFile* file = nullptr;
        hr = shellLink->QueryInterface(IID_PPV_ARGS(&file));
        if (SUCCEEDED(hr)) {
            std::error_code ec;
            fs::create_directories(link.parent_path(), ec);
            hr = file->Save(link.c_str(), TRUE);
            ok = SUCCEEDED(hr);
            file->Release();
        }
        shellLink->Release();
    }
    if (!ok && error) {
        *error = L"cannot create the shortcut (HRESULT " + std::to_wstring(static_cast<unsigned long>(hr)) + L")";
    }
    if (uninit) {
        CoUninitialize();
    }
    return ok;
}

namespace {
bool setString(HKEY key, const wchar_t* name, const std::wstring& value)
{
    return RegSetValueExW(key, name, 0, REG_SZ, reinterpret_cast<const BYTE*>(value.c_str()),
                          static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t))) == ERROR_SUCCESS;
}
bool setDword(HKEY key, const wchar_t* name, uint32_t value)
{
    return RegSetValueExW(key, name, 0, REG_DWORD, reinterpret_cast<const BYTE*>(&value), sizeof(value)) == ERROR_SUCCESS;
}
} // namespace

bool writeUninstallEntry(const UninstallEntry& e, std::wstring* error)
{
    HKEY key = nullptr;
    const LONG rc = RegCreateKeyExW(HKEY_CURRENT_USER, kUninstallKeyPath, 0, nullptr, 0, KEY_WRITE, nullptr, &key, nullptr);
    if (rc != ERROR_SUCCESS) {
        if (error) {
            *error = L"cannot create the uninstall registry key (error " + std::to_wstring(rc) + L")";
        }
        return false;
    }
    const bool ok = setString(key, L"DisplayName", e.displayName) && setString(key, L"DisplayVersion", e.displayVersion) &&
                    setString(key, L"Publisher", e.publisher) && setString(key, L"InstallLocation", e.installLocation) &&
                    setString(key, L"DisplayIcon", e.displayIcon) && setString(key, L"UninstallString", e.uninstallString) &&
                    setString(key, L"QuietUninstallString", e.quietUninstallString) &&
                    setDword(key, L"EstimatedSize", e.estimatedSizeKb) && setDword(key, L"NoModify", e.noModify) &&
                    setDword(key, L"NoRepair", e.noRepair);
    RegCloseKey(key);
    if (!ok && error) {
        *error = L"cannot write the uninstall registry values";
    }
    return ok;
}

bool deleteUninstallEntry()
{
    const LONG rc = RegDeleteKeyW(HKEY_CURRENT_USER, kUninstallKeyPath);
    return rc == ERROR_SUCCESS || rc == ERROR_FILE_NOT_FOUND;
}

std::optional<std::wstring> readInstallLocation()
{
    wchar_t buf[MAX_PATH * 2];
    DWORD size = sizeof(buf) - sizeof(wchar_t);
    const LONG rc = RegGetValueW(HKEY_CURRENT_USER, kUninstallKeyPath, L"InstallLocation", RRF_RT_REG_SZ, nullptr, buf, &size);
    if (rc != ERROR_SUCCESS) {
        return std::nullopt;
    }
    return std::wstring(buf);
}

bool scheduleSelfDelete(const fs::path& exe, const fs::path& dirToRemove)
{
    // ping as a delay: the uninstaller must have exited before its file can be deleted
    std::wstring cmd = L"cmd.exe /d /c \"ping -n 4 127.0.0.1 >nul & del /f /q \"" + exe.wstring() + L"\"";
    if (!dirToRemove.empty()) {
        cmd += L" & rmdir \"" + dirToRemove.wstring() + L"\"";
    }
    cmd += L"\"";
    const fs::path temp = knownFolder(KnownFolder::Temp);
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW | DETACHED_PROCESS, nullptr,
                        temp.empty() ? nullptr : temp.c_str(), &si, &pi)) {
        return false;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return true;
}

} // namespace rbsetup::platform
