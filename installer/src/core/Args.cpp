#include "core/Args.h"

#include "core/Text.h"

namespace rbsetup {

CommandLine parseCommandLine(const std::vector<std::wstring>& args)
{
    CommandLine cl;
    for (const auto& raw : args) {
        if (raw.size() < 2 || (raw[0] != L'/' && raw[0] != L'-')) {
            cl.unknown.push_back(raw);
            continue;
        }
        const size_t start = (raw[0] == L'-' && raw.size() > 2 && raw[1] == L'-') ? 2 : 1;
        std::wstring key = raw.substr(start);
        std::wstring value;
        bool hasValue = false;
        const size_t sep = key.find_first_of(L"=:");
        if (sep != std::wstring::npos) {
            value = key.substr(sep + 1);
            key.resize(sep);
            hasValue = true;
        }
        // a quoted value that survived the shell
        if (value.size() >= 2 && value.front() == L'"' && value.back() == L'"') {
            value = value.substr(1, value.size() - 2);
        }
        auto is = [&](const wchar_t* name) { return iequals(key, name); };
        if (is(L"S") && !hasValue) {
            cl.silent = true;
        } else if (is(L"uninstall") && !hasValue) {
            cl.uninstall = true;
        } else if (is(L"noshortcut") && !hasValue) {
            cl.noShortcut = true;
        } else if (is(L"noregistry") && !hasValue) {
            cl.noRegistry = true;
        } else if (is(L"dir") && hasValue && !value.empty()) {
            cl.dir = value;
        } else if (is(L"community") && hasValue && !value.empty()) {
            cl.community = value;
        } else if (is(L"payload") && hasValue && !value.empty()) {
            cl.payload = value;
        } else if (is(L"preview") && hasValue && !value.empty()) {
            cl.preview = value;
        } else if (is(L"log") && hasValue && !value.empty()) {
            cl.log = value;
        } else {
            cl.unknown.push_back(raw);
        }
    }
    return cl;
}

} // namespace rbsetup
