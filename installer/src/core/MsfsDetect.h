#pragma once
// Detection of MSFS 2024 (Microsoft Store and Steam editions) from their UserCfg.opt.
#include <filesystem>
#include <string>
#include <vector>

namespace rbsetup {

enum class MsfsEdition { Store, Steam };

struct MsfsInstall {
    MsfsEdition edition = MsfsEdition::Store;
    std::wstring label;                // "Microsoft Store" / "Steam"
    std::filesystem::path dataDir;     // folder of UserCfg.opt
    std::filesystem::path userCfg;
    std::filesystem::path community;   // from InstalledPackagesPath, or <dataDir>\Packages\Community
    bool communityFromUserCfg = false;
};

// Store folder: <localAppData>\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache
std::filesystem::path storeDataDir(const std::filesystem::path& localAppData);
// Steam folder: <appData>\Microsoft Flight Simulator 2024
std::filesystem::path steamDataDir(const std::filesystem::path& appData);

// The editions whose UserCfg.opt exists, Store first.
std::vector<MsfsInstall> detectMsfs(const std::filesystem::path& localAppData, const std::filesystem::path& appData);

// Builds the entry of an edition from its data folder (reads UserCfg.opt if it exists).
MsfsInstall describeInstall(MsfsEdition edition, const std::filesystem::path& dataDir);

} // namespace rbsetup
