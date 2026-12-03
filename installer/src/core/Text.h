#pragma once
// Small string helpers shared by the logic: UTF-8 <-> UTF-16 and ASCII-oriented trimming and comparison.
#include <string>
#include <string_view>

namespace rbsetup {

std::wstring utf8ToWide(std::string_view utf8);
std::string wideToUtf8(std::wstring_view wide);

std::string trim(std::string_view text);
std::wstring trimW(std::wstring_view text);

// Case-insensitive comparison (simple Unicode lower-casing of each UTF-16 unit).
bool iequals(std::wstring_view a, std::wstring_view b);
bool iequalsAscii(std::string_view a, std::string_view b);

// Path comparison: case-insensitive, '/' equals '\', trailing separators ignored.
bool samePathText(std::wstring_view a, std::wstring_view b);

} // namespace rbsetup
