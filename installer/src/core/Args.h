#pragma once
// Command line of the installer: /S silent, /uninstall and the test overrides.
#include <optional>
#include <string>
#include <vector>

namespace rbsetup {

struct CommandLine {
    bool silent = false;
    bool uninstall = false;
    bool noShortcut = false;   // uninstall: leave the shortcut of the user manual alone
    bool noRegistry = false;
    std::optional<std::wstring> dir;       // /dir=<install folder>
    std::optional<std::wstring> community; // /community=<Community folder>
    std::optional<std::wstring> payload;   // /payload=<zip>: use this zip instead of the embedded one (development)
    std::optional<std::wstring> log;       // /log=<file>
    std::optional<std::wstring> preview;   // /preview=<folder>: render the wizard pages to PNG files and exit
    std::vector<std::wstring> unknown;
};

// args: the arguments without the program name. Switches start with '/' or '-' and are case-insensitive;
// values follow '=' (or ':').
CommandLine parseCommandLine(const std::vector<std::wstring>& args);

} // namespace rbsetup
