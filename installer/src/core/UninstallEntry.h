#pragma once
// Values of HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Readback (the registry write is in the engine).
#include <cstdint>
#include <string>

namespace rbsetup {

inline constexpr const wchar_t* kUninstallKeyPath = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Readback";

struct UninstallEntry {
    std::wstring displayName;
    std::wstring displayVersion;
    std::wstring publisher;
    std::wstring installLocation;
    std::wstring displayIcon;
    std::wstring uninstallString;
    std::wstring quietUninstallString;
    uint32_t estimatedSizeKb = 0;
    uint32_t noModify = 1;
    uint32_t noRepair = 1;
};

UninstallEntry makeUninstallEntry(const std::wstring& version, const std::wstring& installDir, uint64_t installedBytes);

} // namespace rbsetup
