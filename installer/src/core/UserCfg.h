#pragma once
// UserCfg.opt of MSFS: the line  InstalledPackagesPath "D:\MSFS\2024"  gives the folder that holds Community.
#include <optional>
#include <string>
#include <string_view>

namespace rbsetup {

std::optional<std::wstring> parseInstalledPackagesPath(std::string_view userCfgText);

// <packages path>\Community
std::wstring communityFromPackagesPath(const std::wstring& packagesPath);

} // namespace rbsetup
