#include "core/UninstallEntry.h"

#include "core/Manifest.h"

namespace rbsetup {

UninstallEntry makeUninstallEntry(const std::wstring& version, const std::wstring& installDir, uint64_t installedBytes)
{
    std::wstring dir = installDir;
    while (dir.size() > 3 && (dir.back() == L'\\' || dir.back() == L'/')) {
        dir.pop_back();
    }
    const std::wstring sep = (!dir.empty() && dir.back() == L'\\') ? L"" : L"\\";
    const std::wstring uninstall = L"\"" + dir + sep + kUninstallExeName + L"\" /uninstall";
    UninstallEntry e;
    e.displayName = L"Readback";
    e.displayVersion = version;
    e.publisher = L"Jacinsoft";
    e.installLocation = dir;
    e.displayIcon = dir + sep + kUninstallExeName + L",0"; // the setup carries the Readback icon
    e.uninstallString = uninstall;
    e.quietUninstallString = uninstall + L" /S";
    const uint64_t kb = (installedBytes + 1023) / 1024;
    e.estimatedSizeKb = kb > 0xFFFFFFFFull ? 0xFFFFFFFFu : static_cast<uint32_t>(kb);
    return e;
}

} // namespace rbsetup
