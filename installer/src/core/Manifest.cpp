#include "core/Manifest.h"

#include "core/Text.h"

namespace rbsetup {

std::string serializeManifest(const InstallManifest& m)
{
    std::string out = "[Readback]\r\n";
    auto put = [&out](const char* key, const std::wstring& value) {
        out += key;
        out += '=';
        out += wideToUtf8(value);
        out += "\r\n";
    };
    put("version", m.version);
    put("installDir", m.installDir);
    put("communityDir", m.communityDir);
    for (const auto& f : m.communityFolders) {
        put("communityFolder", f);
    }
    put("manualShortcut", m.manualShortcutPath);
    put("registry", m.registry ? L"1" : L"0");
    for (const auto& f : m.files) {
        put("file", f);
    }
    return out;
}

std::optional<InstallManifest> parseManifest(std::string_view text)
{
    if (text.size() >= 3 && text.substr(0, 3) == "\xEF\xBB\xBF") {
        text.remove_prefix(3);
    }
    InstallManifest m;
    bool header = false;
    size_t pos = 0;
    while (pos <= text.size()) {
        size_t eol = text.find('\n', pos);
        if (eol == std::string_view::npos) {
            eol = text.size();
        }
        std::string line(text.substr(pos, eol - pos));
        pos = eol + 1;
        while (!line.empty() && line.back() == '\r') {
            line.pop_back();
        }
        if (line.empty() || line[0] == ';') {
            continue;
        }
        if (line == "[Readback]") {
            header = true;
            continue;
        }
        const size_t eq = line.find('=');
        if (eq == std::string::npos) {
            continue;
        }
        const std::string key = line.substr(0, eq);
        const std::wstring value = utf8ToWide(line.substr(eq + 1));
        if (key == "version") {
            m.version = value;
        } else if (key == "installDir") {
            m.installDir = value;
        } else if (key == "communityDir") {
            m.communityDir = value;
        } else if (key == "communityFolder") {
            m.communityFolders.push_back(value);
        } else if (key == "manualShortcut") {
            m.manualShortcutPath = value;
        } else if (key == "registry") {
            m.registry = value == L"1";
        } else if (key == "file") {
            m.files.push_back(value);
        }
    }
    if (!header || m.installDir.empty()) {
        return std::nullopt;
    }
    return m;
}

} // namespace rbsetup
