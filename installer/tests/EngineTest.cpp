// Install and uninstall on temporary folders. The registry and the Start menu are never touched
// (writeRegistry = false, skipShortcut) and the simulator check is off: these tests must not depend on MSFS running.
#include "core/FileIo.h"
#include "core/Manifest.h"
#include "core/Text.h"
#include "engine/Engine.h"
#include "engine/Platform.h"

#include <gtest/gtest.h>
#include <miniz.h>
#include <windows.h>

#include <filesystem>
#include <fstream>
#include <vector>

using namespace rbsetup;
namespace fs = std::filesystem;

namespace {

class TempDir {
public:
    TempDir()
    {
        static int counter = 0;
        path = fs::temp_directory_path() / (L"rbsetup-engine-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(++counter));
        fs::remove_all(path);
        fs::create_directories(path);
    }
    ~TempDir()
    {
        std::error_code ec;
        fs::remove_all(path, ec);
    }
    fs::path path;
};

struct ZipBuilder {
    mz_zip_archive zw{};
    void* buf = nullptr;
    size_t size = 0;
    ZipBuilder() { mz_zip_writer_init_heap(&zw, 0, 0); }
    void add(const char* name, const std::string& data) { mz_zip_writer_add_mem(&zw, name, data.data(), data.size(), MZ_DEFAULT_LEVEL); }
    void finish()
    {
        mz_zip_writer_finalize_heap_archive(&zw, &buf, &size);
        mz_zip_writer_end(&zw);
    }
    ~ZipBuilder() { mz_free(buf); }
};

struct Fixture {
    TempDir t;
    fs::path app = t.path / L"app";
    fs::path community = t.path / L"Community";

    InstallOptions options() const
    {
        InstallOptions o;
        o.installDir = app;
        o.communityDir = community;
        o.writeRegistry = false;
        o.checkSimulator = false;
        o.version = L"1.2.3";
        return o;
    }
    UninstallOptions uninstallOptions() const
    {
        UninstallOptions u;
        u.installDir = app;
        u.skipRegistry = true;
        u.skipShortcut = true;
        u.checkSimulator = false;
        return u;
    }
};

std::string read(const fs::path& p) { return readFileBytes(p).value_or("<missing>"); }

bool hasNote(const OperationResult& r, const std::wstring& text)
{
    for (const auto& n : r.notes) {
        if (n.find(text) != std::wstring::npos) {
            return true;
        }
    }
    return false;
}

} // namespace

TEST(Engine, InstallsEverythingAndUninstalls)
{
    Fixture f;
    ZipBuilder z;
    z.add("Readback/LICENSE.txt", "GPL");
    z.add("Readback/NOTICE.txt", "NOTICE");
    z.add("Community/jacinsoft-readback/manifest.json", "{}");
    z.add("Community/jacinsoft-readback/html_ui/efb_ui/efb_apps/Readback/Readback.js", "JS");
    z.add("INSTALL.txt", "doc");
    z.finish();
    // pre-existing content of the package folder is replaced; other packages are left alone
    fs::create_directories(f.community / L"jacinsoft-readback");
    std::ofstream(f.community / L"jacinsoft-readback" / L"stale.txt") << "old";
    fs::create_directories(f.community / L"other-addon");
    std::ofstream(f.community / L"other-addon" / L"layout.json") << "{}";

    InstallOptions o = f.options();
    o.selfExe = f.t.path / L"setup.exe";
    std::ofstream(o.selfExe) << "SETUP";
    std::vector<int> percents;
    const OperationResult r = runInstall(z.buf, z.size, o, [&percents](int p, const std::wstring&) { percents.push_back(p); });
    ASSERT_TRUE(r.ok) << wideToUtf8(r.error);

    EXPECT_EQ(read(f.app / L"LICENSE.txt"), "GPL");
    EXPECT_EQ(read(f.app / L"NOTICE.txt"), "NOTICE");
    EXPECT_FALSE(fs::exists(f.app / L"INSTALL.txt"));
    EXPECT_EQ(read(f.app / L"uninstall.exe"), "SETUP");
    EXPECT_EQ(read(f.community / L"jacinsoft-readback" / L"manifest.json"), "{}");
    EXPECT_EQ(read(f.community / L"jacinsoft-readback" / L"html_ui" / L"efb_ui" / L"efb_apps" / L"Readback" / L"Readback.js"), "JS");
    EXPECT_FALSE(fs::exists(f.community / L"jacinsoft-readback" / L"stale.txt"));
    EXPECT_TRUE(fs::exists(f.community / L"other-addon" / L"layout.json"));
    EXPECT_TRUE(hasNote(r, L"Installed jacinsoft-readback"));
    EXPECT_FALSE(percents.empty());
    EXPECT_EQ(percents.back(), 100);
    for (size_t i = 1; i < percents.size(); ++i) {
        EXPECT_GE(percents[i], percents[i - 1]);
    }

    const auto manifest = parseManifest(read(f.app / L"install.ini"));
    ASSERT_TRUE(manifest);
    EXPECT_EQ(manifest->version, L"1.2.3");
    EXPECT_EQ(manifest->communityFolders, std::vector<std::wstring>{L"jacinsoft-readback"});
    EXPECT_EQ(manifest->files.size(), 2u);
    EXPECT_FALSE(manifest->registry);

    // uninstall: our package and files are gone, the other add-on stays, the folder is removed
    const OperationResult ur = runUninstall(f.uninstallOptions());
    ASSERT_TRUE(ur.ok) << wideToUtf8(ur.error);
    EXPECT_FALSE(fs::exists(f.app));
    EXPECT_FALSE(fs::exists(f.community / L"jacinsoft-readback"));
    EXPECT_TRUE(fs::exists(f.community / L"other-addon" / L"layout.json"));
}

TEST(Engine, UpgradeInPlaceReplacesPackageAndKeepsUserFiles)
{
    Fixture f;
    {
        ZipBuilder z;
        z.add("Readback/LICENSE.txt", "L1");
        z.add("Readback/old-doc.txt", "OLD");
        z.add("Community/jacinsoft-readback/Readback.js", "JS1");
        z.add("Community/jacinsoft-readback/old.js", "OLD");
        z.finish();
        ASSERT_TRUE(runInstall(z.buf, z.size, f.options()).ok);
    }
    // a file of the user stays
    std::ofstream(f.app / L"mine.txt") << "mine";
    ZipBuilder z2;
    z2.add("Readback/LICENSE.txt", "L2");
    z2.add("Community/jacinsoft-readback/Readback.js", "JS2");
    z2.finish();
    const OperationResult upgraded = runInstall(z2.buf, z2.size, f.options());
    ASSERT_TRUE(upgraded.ok) << wideToUtf8(upgraded.error);
    EXPECT_TRUE(hasNote(upgraded, L"Updated jacinsoft-readback"));
    EXPECT_EQ(read(f.app / L"LICENSE.txt"), "L2");
    EXPECT_FALSE(fs::exists(f.app / L"old-doc.txt"));
    EXPECT_TRUE(fs::exists(f.app / L"mine.txt"));
    EXPECT_EQ(read(f.community / L"jacinsoft-readback" / L"Readback.js"), "JS2");
    EXPECT_FALSE(fs::exists(f.community / L"jacinsoft-readback" / L"old.js"));

    // uninstall leaves the user's file and therefore the folder
    ASSERT_TRUE(runUninstall(f.uninstallOptions()).ok);
    EXPECT_TRUE(fs::exists(f.app / L"mine.txt"));
    EXPECT_FALSE(fs::exists(f.app / L"LICENSE.txt"));
    EXPECT_FALSE(fs::exists(f.app / L"install.ini"));
    EXPECT_FALSE(fs::exists(f.community / L"jacinsoft-readback"));
}

TEST(Engine, MovingToAnotherCommunityFolderRemovesThePreviousPackage)
{
    Fixture f;
    ZipBuilder z;
    z.add("Community/jacinsoft-readback/Readback.js", "JS");
    z.finish();
    ASSERT_TRUE(runInstall(z.buf, z.size, f.options()).ok);
    InstallOptions elsewhere = f.options();
    elsewhere.communityDir = f.t.path / L"Community2";
    ASSERT_TRUE(runInstall(z.buf, z.size, elsewhere).ok);
    EXPECT_FALSE(fs::exists(f.community / L"jacinsoft-readback"));
    EXPECT_TRUE(fs::exists(f.t.path / L"Community2" / L"jacinsoft-readback" / L"Readback.js"));
    // without docs in the payload the install folder still gets install.ini
    EXPECT_TRUE(fs::exists(f.app / L"install.ini"));
}

TEST(Engine, UninstallCommunityOverride)
{
    Fixture f;
    ZipBuilder z;
    z.add("Community/jacinsoft-readback/Readback.js", "JS");
    z.finish();
    ASSERT_TRUE(runInstall(z.buf, z.size, f.options()).ok);
    // the package was moved by hand to another Community folder: the override points the uninstaller there
    fs::rename(f.community, f.t.path / L"Moved");
    UninstallOptions u = f.uninstallOptions();
    u.communityOverride = f.t.path / L"Moved";
    ASSERT_TRUE(runUninstall(u).ok);
    EXPECT_FALSE(fs::exists(f.t.path / L"Moved" / L"jacinsoft-readback"));
}

TEST(Engine, ManualShortcutIsRecordedForTheUninstaller)
{
    Fixture f;
    ZipBuilder z;
    z.add("Readback/Readback-Manual.pdf", "PDF");
    z.add("Community/jacinsoft-readback/Readback.js", "JS");
    z.finish();
    ASSERT_TRUE(runInstall(z.buf, z.size, f.options()).ok);
    const fs::path link = f.t.path / L"Menu" / L"Readback User Manual.lnk";
    const OperationResult r = addManualShortcut(f.app, link);
    ASSERT_TRUE(r.ok) << wideToUtf8(r.error);
    EXPECT_TRUE(fs::exists(link));
    const auto manifest = parseManifest(read(f.app / L"install.ini"));
    ASSERT_TRUE(manifest);
    EXPECT_EQ(fs::path(manifest->manualShortcutPath), link);

    // an upgrade keeps it; the uninstaller removes it
    ASSERT_TRUE(runInstall(z.buf, z.size, f.options()).ok);
    EXPECT_TRUE(fs::exists(link));
    UninstallOptions u = f.uninstallOptions();
    u.skipShortcut = false;
    ASSERT_TRUE(runUninstall(u).ok);
    EXPECT_FALSE(fs::exists(link));
    EXPECT_FALSE(fs::exists(f.app));

    // no manual in the installation: no shortcut
    EXPECT_FALSE(addManualShortcut(f.app, link).ok);
}

TEST(Engine, FailsCleanlyOnBadInput)
{
    Fixture f;
    const std::string junk(64, 'q');
    const OperationResult bad = runInstall(junk.data(), junk.size(), f.options());
    EXPECT_FALSE(bad.ok);
    EXPECT_FALSE(bad.error.empty());
    EXPECT_FALSE(runInstall(nullptr, 0, f.options()).ok);

    InstallOptions none = f.options();
    none.installDir.clear();
    EXPECT_FALSE(runInstall(junk.data(), junk.size(), none).ok);

    // a payload without the Community package, and no Community folder
    ZipBuilder docsOnly;
    docsOnly.add("Readback/LICENSE.txt", "GPL");
    docsOnly.finish();
    EXPECT_FALSE(runInstall(docsOnly.buf, docsOnly.size, f.options()).ok);
    EXPECT_FALSE(fs::exists(f.app));
    ZipBuilder z;
    z.add("Community/jacinsoft-readback/Readback.js", "JS");
    z.finish();
    InstallOptions noCommunity = f.options();
    noCommunity.communityDir.clear();
    EXPECT_FALSE(runInstall(z.buf, z.size, noCommunity).ok);

    UninstallOptions u;
    u.installDir = f.t.path / L"nothing-here";
    u.checkSimulator = false;
    const OperationResult ur = runUninstall(u);
    EXPECT_FALSE(ur.ok);
}

// The simulator check follows the real process list: when MSFS 2024 happens to run, install and uninstall are refused
// with the dedicated flag; otherwise they go through. Either way the flag and the result agree.
TEST(Engine, SimulatorCheckFollowsTheProcessList)
{
    Fixture f;
    ZipBuilder z;
    z.add("Community/jacinsoft-readback/Readback.js", "JS");
    z.finish();
    InstallOptions o = f.options();
    o.checkSimulator = true;
    const OperationResult r = runInstall(z.buf, z.size, o);
    EXPECT_EQ(r.simulatorRunning, platform::isSimulatorRunning());
    EXPECT_EQ(r.ok, !platform::isSimulatorRunning());
    if (r.simulatorRunning) {
        EXPECT_FALSE(fs::exists(f.community / L"jacinsoft-readback"));
        EXPECT_FALSE(r.error.empty());
    }
}
