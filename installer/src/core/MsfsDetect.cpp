#include "core/MsfsDetect.h"

#include "core/FileIo.h"
#include "core/UserCfg.h"

#include <system_error>

namespace fs = std::filesystem;

namespace rbsetup {

fs::path storeDataDir(const fs::path& localAppData)
{
    return localAppData / L"Packages" / L"Microsoft.Limitless_8wekyb3d8bbwe" / L"LocalCache";
}

fs::path steamDataDir(const fs::path& appData)
{
    return appData / L"Microsoft Flight Simulator 2024";
}

MsfsInstall describeInstall(MsfsEdition edition, const fs::path& dataDir)
{
    MsfsInstall m;
    m.edition = edition;
    m.label = edition == MsfsEdition::Store ? L"Microsoft Store" : L"Steam";
    m.dataDir = dataDir;
    m.userCfg = dataDir / L"UserCfg.opt";
    m.community = dataDir / L"Packages" / L"Community";
    if (const auto text = readFileBytes(m.userCfg)) {
        if (const auto packages = parseInstalledPackagesPath(*text)) {
            m.community = fs::path(communityFromPackagesPath(*packages));
            m.communityFromUserCfg = true;
        }
    }
    return m;
}

std::vector<MsfsInstall> detectMsfs(const fs::path& localAppData, const fs::path& appData)
{
    std::vector<MsfsInstall> found;
    std::error_code ec;
    if (!localAppData.empty() && fs::is_regular_file(storeDataDir(localAppData) / L"UserCfg.opt", ec)) {
        found.push_back(describeInstall(MsfsEdition::Store, storeDataDir(localAppData)));
    }
    if (!appData.empty() && fs::is_regular_file(steamDataDir(appData) / L"UserCfg.opt", ec)) {
        found.push_back(describeInstall(MsfsEdition::Steam, steamDataDir(appData)));
    }
    return found;
}

} // namespace rbsetup
