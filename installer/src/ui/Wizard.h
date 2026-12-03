#pragma once
// Win32 wizard (install) and confirmation dialogs (uninstall), plus helpers shared with the silent mode.
#include "core/Args.h"
#include "engine/Engine.h"

#include <windows.h>

#include <filesystem>
#include <string>

namespace rbsetup::ui {

// The zip to install: the RCDATA resource, or the file given with /payload=.
struct Payload {
    const void* data = nullptr;
    size_t size = 0;
    std::string storage; // holds the bytes of a /payload= file
    std::wstring error;
};
Payload loadPayload(const CommandLine& cl);

std::filesystem::path defaultInstallDir();
std::filesystem::path manualShortcutPath(); // Start menu shortcut to the user manual (finish page)
// Folder to uninstall: /dir, the folder of this executable if it has install.ini, or the registry entry.
std::filesystem::path resolveUninstallDir(const CommandLine& cl);

int runWizard(HINSTANCE instance, const CommandLine& cl);
// /preview=<folder>: renders the wizard pages off-screen to PNG files; installs nothing and touches no system state.
int runPreview(HINSTANCE instance, const CommandLine& cl);
int runUninstallInteractive(const CommandLine& cl);

} // namespace rbsetup::ui
