#pragma once
// install.ini: what the installer put where, read back by the uninstaller.
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace rbsetup {

struct InstallManifest {
    std::wstring version;
    std::wstring installDir;
    std::wstring communityDir;      // empty: no Community folder installed
    std::vector<std::wstring> communityFolders; // folders of communityDir installed (names)
    std::wstring manualShortcutPath;// empty: no shortcut to the user manual (only if the package ships one)
    bool registry = false;          // HKCU uninstall entry written
    std::vector<std::wstring> files; // installed files, relative to installDir (docs; without install.ini and uninstall.exe)
};

inline constexpr const wchar_t* kManifestFileName = L"install.ini";
inline constexpr const wchar_t* kUninstallExeName = L"uninstall.exe";

// UTF-8, one key=value per line ("file" and "communityFolder" repeat).
std::string serializeManifest(const InstallManifest& m);
std::optional<InstallManifest> parseManifest(std::string_view text);

} // namespace rbsetup
