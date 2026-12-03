#include "engine/Engine.h"

#include "core/FileIo.h"
#include "core/Manifest.h"
#include "core/Text.h"
#include "core/UninstallEntry.h"
#include "core/ZipExtract.h"
#include "engine/Platform.h"

#include <algorithm>
#include <set>
#include <system_error>

namespace fs = std::filesystem;

namespace rbsetup {

namespace {

constexpr const wchar_t* kSimulatorRunningText =
    L"Microsoft Flight Simulator 2024 is running. Close it so that the Readback package can be updated, and try again.";

void report(const ProgressFn& progress, int percent, const std::wstring& step)
{
    if (progress) {
        progress(std::clamp(percent, 0, 100), step);
    }
}

fs::path absoluteNormal(const fs::path& p)
{
    std::error_code ec;
    fs::path a = fs::absolute(p, ec);
    return (ec ? p : a).lexically_normal();
}

std::wstring withoutTrailingSeparator(fs::path p)
{
    std::wstring s = p.wstring();
    while (s.size() > 3 && (s.back() == L'\\' || s.back() == L'/')) {
        s.pop_back();
    }
    return s;
}

bool isInside(const fs::path& file, const fs::path& dir)
{
    const fs::path parent = absoluteNormal(file).parent_path();
    return samePathText(withoutTrailingSeparator(parent), withoutTrailingSeparator(absoluteNormal(dir)));
}

std::wstring errorText(const std::error_code& ec)
{
    return utf8ToWide(ec.message());
}

// Folder names of Community must be plain names.
bool isPlainName(const std::wstring& name)
{
    return !name.empty() && name != L"." && name != L".." && name.find_first_of(L"\\/:*?\"<>|") == std::wstring::npos;
}

} // namespace

OperationResult runInstall(const void* payload, size_t payloadSize, const InstallOptions& options, const ProgressFn& progress)
{
    OperationResult result;
    auto fail = [&result](std::wstring message) {
        result.ok = false;
        result.error = std::move(message);
        return result;
    };

    if (options.installDir.empty()) {
        return fail(L"The install folder is empty.");
    }
    const fs::path installDir = absoluteNormal(options.installDir);
    if (!installDir.has_relative_path()) {
        return fail(L"Choose a folder, not a drive root, to install Readback.");
    }
    if (options.communityDir.empty()) {
        return fail(L"The MSFS Community folder is not set.");
    }
    const fs::path communityDir = absoluteNormal(options.communityDir);
    std::error_code ec;

    report(progress, 0, L"Checking the installation");
    if (options.checkSimulator && platform::isSimulatorRunning()) {
        result.simulatorRunning = true;
        return fail(kSimulatorRunningText);
    }

    ZipArchive zip;
    {
        std::string err;
        if (!zip.open(payload, payloadSize, &err)) {
            return fail(L"Cannot read the installer payload: " + utf8ToWide(err));
        }
    }

    // classify the entries: Readback/ (docs, into the install folder) and Community/<package>/ (into Community)
    struct Item {
        const ZipEntry* entry;
        fs::path destination;
        std::wstring relative; // for the manifest (install folder files)
    };
    std::vector<Item> docItems;
    std::vector<Item> communityItems;
    std::set<std::wstring> communityFolders;
    uint64_t totalBytes = 0;
    for (const auto& e : zip.entries()) {
        const std::string& n = e.name;
        if (e.isDirectory) {
            continue;
        }
        if (n.rfind("Readback/", 0) == 0) {
            const std::wstring rel = utf8ToWide(n.substr(9));
            docItems.push_back({&e, installDir / fs::path(rel), fs::path(rel).make_preferred().wstring()});
            totalBytes += e.size;
        } else if (n.rfind("Community/", 0) == 0) {
            const std::wstring rel = utf8ToWide(n.substr(10));
            const size_t slash = rel.find(L'/');
            if (slash == std::wstring::npos) {
                continue;
            }
            const std::wstring folder = rel.substr(0, slash);
            if (!isPlainName(folder)) {
                return fail(L"Unexpected folder in the payload: " + folder);
            }
            communityFolders.insert(folder);
            communityItems.push_back({&e, communityDir / fs::path(rel), {}});
            totalBytes += e.size;
        }
    }
    if (communityFolders.empty()) {
        return fail(L"The installer payload does not contain the Readback package.");
    }

    // previous installation: remove its files, so that upgrades leave nothing stale
    InstallManifest previous;
    bool hasPrevious = false;
    if (const auto text = readFileBytes(installDir / kManifestFileName)) {
        if (const auto m = parseManifest(*text)) {
            previous = *m;
            hasPrevious = true;
        }
    }
    if (hasPrevious) {
        report(progress, 2, L"Removing the previous version");
        for (const auto& f : previous.files) {
            fs::remove(installDir / fs::path(f), ec);
        }
        // the package of a previous installation in another Community folder
        if (!previous.communityDir.empty() && !samePathText(previous.communityDir, communityDir.wstring())) {
            for (const auto& folder : previous.communityFolders) {
                if (isPlainName(folder)) {
                    fs::remove_all(fs::path(previous.communityDir) / folder, ec);
                }
            }
        }
    }

    uint64_t doneBytes = 0;
    auto extractAll = [&](const std::vector<Item>& items) -> bool {
        for (const auto& item : items) {
            report(progress, 5 + static_cast<int>(75 * (totalBytes ? double(doneBytes) / double(totalBytes) : 1.0)),
                   L"Copying " + item.destination.filename().wstring());
            std::string err;
            if (!zip.extract(*item.entry, item.destination, &err)) {
                fail(L"Installation failed: " + utf8ToWide(err));
                return false;
            }
            doneBytes += item.entry->size;
        }
        return true;
    };

    // Community package: replace the folders of the same name
    for (const auto& folder : communityFolders) {
        report(progress, 5 + static_cast<int>(75 * (totalBytes ? double(doneBytes) / double(totalBytes) : 1.0)), L"Replacing " + folder);
        fs::remove_all(communityDir / folder, ec);
        if (ec) {
            return fail(L"Cannot replace " + (communityDir / folder).wstring() + L": " + errorText(ec));
        }
    }
    if (!extractAll(communityItems)) {
        return result;
    }
    for (const auto& folder : communityFolders) {
        result.notes.push_back((hasPrevious ? L"Updated " : L"Installed ") + folder + L" in " + communityDir.wstring());
    }

    // docs in the install folder
    if (!extractAll(docItems)) {
        return result;
    }

    // uninstaller
    report(progress, 85, L"Writing the uninstaller");
    if (!options.selfExe.empty()) {
        const fs::path target = installDir / kUninstallExeName;
        if (absoluteNormal(options.selfExe) != absoluteNormal(target)) {
            fs::create_directories(installDir, ec);
            fs::copy_file(options.selfExe, target, fs::copy_options::overwrite_existing, ec);
            if (ec) {
                result.warnings.push_back(L"Cannot create uninstall.exe: " + errorText(ec));
            }
        }
    }

    InstallManifest manifest;
    manifest.version = options.version;
    manifest.installDir = installDir.wstring();
    manifest.communityDir = communityDir.wstring();
    manifest.communityFolders.assign(communityFolders.begin(), communityFolders.end());
    for (const auto& item : docItems) {
        manifest.files.push_back(item.relative);
    }

    // the shortcut to the user manual of a previous installation is kept, pointing to the new manual
    if (hasPrevious && !previous.manualShortcutPath.empty()) {
        const fs::path manual = installDir / kManualFileName;
        std::wstring err;
        if (fs::exists(manual, ec) &&
            platform::createShortcut(previous.manualShortcutPath, manual, installDir, L"Readback user manual", &err, false)) {
            manifest.manualShortcutPath = previous.manualShortcutPath;
        } else {
            fs::remove(previous.manualShortcutPath, ec);
        }
    }

    // registry
    if (options.writeRegistry) {
        report(progress, 95, L"Registering the uninstaller");
        std::wstring err;
        if (platform::writeUninstallEntry(makeUninstallEntry(options.version, installDir.wstring(), totalBytes), &err)) {
            manifest.registry = true;
        } else {
            result.warnings.push_back(err);
        }
    }

    report(progress, 98, L"Finishing");
    std::string err;
    if (!writeFileBytes(installDir / kManifestFileName, serializeManifest(manifest), &err)) {
        return fail(L"Cannot write install.ini: " + utf8ToWide(err));
    }
    report(progress, 100, L"Done");
    result.ok = true;
    return result;
}

OperationResult runUninstall(const UninstallOptions& options, const ProgressFn& progress)
{
    OperationResult result;
    auto fail = [&result](std::wstring message) {
        result.ok = false;
        result.error = std::move(message);
        return result;
    };
    if (options.installDir.empty()) {
        return fail(L"The install folder is unknown.");
    }
    const fs::path installDir = absoluteNormal(options.installDir);
    std::error_code ec;

    report(progress, 0, L"Reading the installation");
    const auto text = readFileBytes(installDir / kManifestFileName);
    const auto manifest = text ? parseManifest(*text) : std::nullopt;
    if (!manifest) {
        return fail(L"Readback is not installed in " + installDir.wstring() + L" (install.ini not found).");
    }
    if (options.checkSimulator && platform::isSimulatorRunning()) {
        result.simulatorRunning = true;
        return fail(kSimulatorRunningText);
    }

    // Community package
    report(progress, 25, L"Removing the Community package");
    const fs::path communityDir = !options.communityOverride.empty() ? absoluteNormal(options.communityOverride)
                                                                     : fs::path(manifest->communityDir);
    if (!communityDir.empty()) {
        for (const auto& folder : manifest->communityFolders) {
            if (!isPlainName(folder)) {
                continue;
            }
            const fs::path target = communityDir / folder;
            if (fs::exists(target, ec)) {
                fs::remove_all(target, ec);
                if (ec) {
                    result.warnings.push_back(L"Cannot remove " + target.wstring() + L": " + errorText(ec));
                } else {
                    result.notes.push_back(L"Removed " + target.wstring());
                }
            }
        }
    }

    // files
    report(progress, 40, L"Removing the files");
    std::set<fs::path> dirs;
    size_t index = 0;
    for (const auto& rel : manifest->files) {
        const fs::path file = installDir / fs::path(rel);
        // never leave the install folder, whatever install.ini says
        if (rel.find(L"..") != std::wstring::npos) {
            continue;
        }
        fs::remove(file, ec);
        if (ec) {
            result.warnings.push_back(L"Cannot remove " + file.wstring() + L": " + errorText(ec));
        }
        for (fs::path d = file.parent_path(); d != installDir && d.has_relative_path() && d.wstring().size() > installDir.wstring().size();
             d = d.parent_path()) {
            dirs.insert(d);
        }
        if (++index % 20 == 0) {
            report(progress, 40 + static_cast<int>(40.0 * double(index) / double(manifest->files.size())), L"Removing the files");
        }
    }
    // deepest folders first; only empty folders go
    std::vector<fs::path> ordered(dirs.begin(), dirs.end());
    std::sort(ordered.begin(), ordered.end(), [](const fs::path& a, const fs::path& b) { return a.wstring().size() > b.wstring().size(); });
    for (const auto& d : ordered) {
        fs::remove(d, ec);
    }

    // shortcut, registry
    report(progress, 85, L"Removing the registry entry");
    if (!options.skipShortcut && !manifest->manualShortcutPath.empty()) {
        fs::remove(manifest->manualShortcutPath, ec);
    }
    if (!options.skipRegistry && manifest->registry) {
        if (!platform::deleteUninstallEntry()) {
            result.warnings.push_back(L"Cannot remove the uninstall registry entry.");
        }
    }

    // install.ini, uninstall.exe and the folder
    report(progress, 95, L"Cleaning up");
    const fs::path uninstallExe = installDir / kUninstallExeName;
    const bool selfInside = !options.selfExe.empty() && isInside(options.selfExe, installDir);
    fs::remove(installDir / kManifestFileName, ec);
    if (selfInside) {
        platform::scheduleSelfDelete(absoluteNormal(options.selfExe), installDir);
        result.notes.push_back(L"The uninstaller deletes itself when it exits.");
    } else {
        fs::remove(uninstallExe, ec);
        fs::remove(installDir, ec); // only if empty
    }
    report(progress, 100, L"Done");
    result.ok = true;
    return result;
}

OperationResult addManualShortcut(const fs::path& installDir, const fs::path& link)
{
    OperationResult result;
    std::error_code ec;
    const fs::path manual = installDir / kManualFileName;
    if (!fs::exists(manual, ec)) {
        result.error = L"The user manual is not installed (" + manual.wstring() + L").";
        return result;
    }
    const fs::path ini = installDir / kManifestFileName;
    const auto text = readFileBytes(ini);
    auto manifest = text ? parseManifest(*text) : std::nullopt;
    if (!manifest) {
        result.error = L"Cannot read " + ini.wstring();
        return result;
    }
    std::wstring err;
    if (!platform::createShortcut(link, manual, installDir, L"Readback user manual", &err, false)) {
        result.error = err;
        return result;
    }
    manifest->manualShortcutPath = link.wstring();
    std::string writeError;
    if (!writeFileBytes(ini, serializeManifest(*manifest), &writeError)) {
        result.error = L"Cannot update install.ini: " + utf8ToWide(writeError);
        return result;
    }
    result.ok = true;
    result.notes.push_back(L"Start menu shortcut to the user manual created.");
    return result;
}

} // namespace rbsetup
