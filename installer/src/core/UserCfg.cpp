#include "core/UserCfg.h"

#include "core/Text.h"

namespace rbsetup {

std::optional<std::wstring> parseInstalledPackagesPath(std::string_view text)
{
    constexpr std::string_view key = "InstalledPackagesPath";
    if (text.size() >= 3 && text.substr(0, 3) == "\xEF\xBB\xBF") {
        text.remove_prefix(3);
    }
    size_t pos = 0;
    while (pos <= text.size()) {
        size_t eol = text.find('\n', pos);
        if (eol == std::string_view::npos) {
            eol = text.size();
        }
        const std::string line = trim(text.substr(pos, eol - pos));
        pos = eol + 1;
        if (line.size() <= key.size() || line.compare(0, key.size(), key) != 0) {
            continue;
        }
        const char next = line[key.size()];
        if (next != ' ' && next != '\t') {
            continue;
        }
        std::string value = trim(std::string_view(line).substr(key.size()));
        if (!value.empty() && value.front() == '"') {
            const size_t close = value.rfind('"');
            value = close > 0 ? value.substr(1, close - 1) : value.substr(1);
        }
        value = trim(value);
        if (value.empty()) {
            return std::nullopt;
        }
        return utf8ToWide(value);
    }
    return std::nullopt;
}

std::wstring communityFromPackagesPath(const std::wstring& packagesPath)
{
    std::wstring p = packagesPath;
    while (!p.empty() && (p.back() == L'\\' || p.back() == L'/')) {
        p.pop_back();
    }
    return p + L"\\Community";
}

} // namespace rbsetup
