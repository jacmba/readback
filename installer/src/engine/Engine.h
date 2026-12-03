#pragma once
// Install and uninstall operations, without UI. The UI and the silent mode call these.
#include <cstddef>
#include <filesystem>
#include <functional>
#include <string>
#include <vector>

namespace rbsetup {

// Optional user manual installed in the install folder (part of the payload when there is one): the finish page then
// offers a Start menu shortcut to it (addManualShortcut).
inline constexpr const wchar_t* kManualFileName = L"Readback-Manual.pdf";

struct InstallOptions {
    std::filesystem::path installDir;   // docs, uninstall.exe and install.ini
    std::filesystem::path communityDir; // MSFS Community folder: the package is copied here
    bool writeRegistry = true;
    bool checkSimulator = true;         // refuse to run while MSFS 2024 is running
    std::wstring version;
    std::filesystem::path selfExe;      // copied as <installDir>\uninstall.exe (empty: not copied)
};

struct UninstallOptions {
    std::filesystem::path installDir;
    std::filesystem::path communityOverride; // replaces the Community folder recorded in install.ini
    bool skipShortcut = false;
    bool skipRegistry = false;
    bool checkSimulator = true;
    std::filesystem::path selfExe;           // running executable: if it is inside installDir it is deleted afterwards
};

struct OperationResult {
    bool ok = false;
    bool simulatorRunning = false;     // MSFS 2024 runs: close it and retry
    std::wstring error;                // when !ok
    std::vector<std::wstring> notes;   // what was done and what was skipped, for the finish page and the log
    std::vector<std::wstring> warnings;// non-fatal problems (shortcut, registry, files in use)
};

using ProgressFn = std::function<void(int percent, const std::wstring& step)>;

OperationResult runInstall(const void* payload, size_t payloadSize, const InstallOptions& options, const ProgressFn& progress = {});
OperationResult runUninstall(const UninstallOptions& options, const ProgressFn& progress = {});

// Creates `link` to the user manual of the installation in installDir and records it in install.ini, so that the
// uninstaller removes it. Called after runInstall (finish page of the wizard).
OperationResult addManualShortcut(const std::filesystem::path& installDir, const std::filesystem::path& link);

} // namespace rbsetup
