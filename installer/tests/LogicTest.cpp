#include "core/Args.h"
#include "core/FileIo.h"
#include "core/Manifest.h"
#include "core/MsfsDetect.h"
#include "core/Text.h"
#include "core/UninstallEntry.h"
#include "core/UserCfg.h"
#include "core/ZipExtract.h"

#include <gtest/gtest.h>
#include <miniz.h>
#include <windows.h>

#include <filesystem>
#include <fstream>

using namespace rbsetup;
namespace fs = std::filesystem;

namespace {

class TempDir {
public:
    TempDir()
    {
        static int counter = 0;
        path = fs::temp_directory_path() / (L"rbsetup-test-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(++counter));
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

} // namespace

TEST(UserCfg, ParsesTheInstalledPackagesPath)
{
    const std::string cfg = "\xEF\xBB\xBF{\r\nSomething 1\r\nInstalledPackagesPath \"D:\\MSFS\\2024\"\r\nOther \"x\"\r\n}\r\n";
    const auto p = parseInstalledPackagesPath(cfg);
    ASSERT_TRUE(p);
    EXPECT_EQ(*p, L"D:\\MSFS\\2024");
    EXPECT_EQ(communityFromPackagesPath(*p), L"D:\\MSFS\\2024\\Community");
    EXPECT_EQ(communityFromPackagesPath(L"D:\\MSFS\\2024\\"), L"D:\\MSFS\\2024\\Community");
}

TEST(UserCfg, ToleratesWhitespaceAndUtf8)
{
    const auto p = parseInstalledPackagesPath("  InstalledPackagesPath\t \"C:\\Juegos \xC3\xA1\\MSFS\"  \n");
    ASSERT_TRUE(p);
    EXPECT_EQ(*p, L"C:\\Juegos \u00e1\\MSFS");
}

TEST(UserCfg, MissingOrMalformedLine)
{
    EXPECT_FALSE(parseInstalledPackagesPath(""));
    EXPECT_FALSE(parseInstalledPackagesPath("InstalledPackagesPathX \"D:\\a\"\n"));
    EXPECT_FALSE(parseInstalledPackagesPath("InstalledPackagesPath \"\"\n"));
    EXPECT_FALSE(parseInstalledPackagesPath("Foo InstalledPackagesPath \"D:\\a\"\n"));
}

TEST(MsfsDetect, FindsStoreAndSteamWithStoreFirst)
{
    TempDir t;
    const fs::path local = t.path / L"Local";
    const fs::path roaming = t.path / L"Roaming";
    const fs::path store = storeDataDir(local);
    const fs::path steam = steamDataDir(roaming);
    fs::create_directories(store);
    fs::create_directories(steam);
    std::ofstream(store / L"UserCfg.opt") << "InstalledPackagesPath \"D:\\MSFS\\2024\"\r\n";
    std::ofstream(steam / L"UserCfg.opt") << "{}\r\n";

    const auto found = detectMsfs(local, roaming);
    ASSERT_EQ(found.size(), 2u);
    EXPECT_EQ(found[0].edition, MsfsEdition::Store);
    EXPECT_EQ(found[0].community, fs::path(L"D:\\MSFS\\2024\\Community"));
    EXPECT_TRUE(found[0].communityFromUserCfg);
    EXPECT_EQ(found[1].edition, MsfsEdition::Steam);
    EXPECT_EQ(found[1].community, steam / L"Packages" / L"Community");
    EXPECT_FALSE(found[1].communityFromUserCfg);
}

TEST(MsfsDetect, NothingWhenThereIsNoUserCfg)
{
    TempDir t;
    EXPECT_TRUE(detectMsfs(t.path / L"a", t.path / L"b").empty());
}

TEST(MsfsDetect, KnownPaths)
{
    EXPECT_EQ(storeDataDir(L"C:\\Users\\x\\AppData\\Local"),
              fs::path(L"C:\\Users\\x\\AppData\\Local\\Packages\\Microsoft.Limitless_8wekyb3d8bbwe\\LocalCache"));
    EXPECT_EQ(steamDataDir(L"C:\\Users\\x\\AppData\\Roaming"),
              fs::path(L"C:\\Users\\x\\AppData\\Roaming\\Microsoft Flight Simulator 2024"));
}

TEST(Manifest, RoundTrip)
{
    InstallManifest m;
    m.version = L"0.1.0";
    m.installDir = L"C:\\Users\\Jos\u00e9\\Readback";
    m.communityDir = L"D:\\MSFS\\2024\\Community";
    m.communityFolders = {L"jacinsoft-readback"};
    m.manualShortcutPath = L"C:\\Menu\\Readback User Manual.lnk";
    m.registry = true;
    m.files = {L"LICENSE.txt", L"docs\\a.txt"};
    const auto parsed = parseManifest(serializeManifest(m));
    ASSERT_TRUE(parsed);
    EXPECT_EQ(parsed->version, m.version);
    EXPECT_EQ(parsed->installDir, m.installDir);
    EXPECT_EQ(parsed->communityDir, m.communityDir);
    EXPECT_EQ(parsed->communityFolders, m.communityFolders);
    EXPECT_EQ(parsed->manualShortcutPath, m.manualShortcutPath);
    EXPECT_TRUE(parsed->registry);
    EXPECT_EQ(parsed->files, m.files);
}

TEST(Manifest, RejectsGarbage)
{
    EXPECT_FALSE(parseManifest("hello"));
    EXPECT_FALSE(parseManifest("[Readback]\r\nversion=1\r\n")); // no install dir
    EXPECT_FALSE(parseManifest("installDir=C:\\x\r\n"));        // no header
}

TEST(UninstallEntry, Values)
{
    const UninstallEntry e = makeUninstallEntry(L"0.1.0", L"C:\\Apps\\Readback\\", 10 * 1024 * 1024 + 1);
    EXPECT_EQ(e.displayName, L"Readback");
    EXPECT_EQ(e.displayVersion, L"0.1.0");
    EXPECT_EQ(e.publisher, L"Jacinsoft");
    EXPECT_EQ(e.installLocation, L"C:\\Apps\\Readback");
    EXPECT_EQ(e.displayIcon, L"C:\\Apps\\Readback\\uninstall.exe,0");
    EXPECT_EQ(e.uninstallString, L"\"C:\\Apps\\Readback\\uninstall.exe\" /uninstall");
    EXPECT_EQ(e.quietUninstallString, L"\"C:\\Apps\\Readback\\uninstall.exe\" /uninstall /S");
    EXPECT_EQ(e.estimatedSizeKb, 10241u);
    EXPECT_EQ(e.noModify, 1u);
    EXPECT_EQ(e.noRepair, 1u);
    EXPECT_STREQ(kUninstallKeyPath, L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Readback");
}

TEST(Args, ParsesSwitchesAndOverrides)
{
    const CommandLine cl = parseCommandLine({L"/S", L"/dir=C:\\a b\\c", L"/COMMUNITY=D:\\Community", L"/noshortcut",
                                             L"/noregistry", L"/uninstall", L"/foo", L"stray"});
    EXPECT_TRUE(cl.silent);
    EXPECT_TRUE(cl.uninstall);
    EXPECT_TRUE(cl.noShortcut);
    EXPECT_TRUE(cl.noRegistry);
    ASSERT_TRUE(cl.dir);
    EXPECT_EQ(*cl.dir, L"C:\\a b\\c");
    EXPECT_EQ(*cl.community, L"D:\\Community");
    EXPECT_EQ(cl.unknown.size(), 2u);
    EXPECT_EQ(parseCommandLine({L"/exexml=E:\\exe.xml", L"/noexexml"}).unknown.size(), 2u); // gone with the app exe
}

TEST(Args, PreviewFolder)
{
    const CommandLine cl = parseCommandLine({L"/preview=D:/shots"});
    ASSERT_TRUE(cl.preview);
    EXPECT_EQ(*cl.preview, L"D:/shots");
    EXPECT_TRUE(cl.unknown.empty());
    EXPECT_FALSE(parseCommandLine({L"/preview"}).preview);
}

TEST(Args, DefaultsAndQuotedValues)
{
    const CommandLine none = parseCommandLine({});
    EXPECT_FALSE(none.silent);
    EXPECT_FALSE(none.dir);
    const CommandLine q = parseCommandLine({L"-s", L"--dir=\"C:\\x y\"", L"/dir"});
    EXPECT_TRUE(q.silent);
    EXPECT_EQ(*q.dir, L"C:\\x y");
    EXPECT_EQ(q.unknown.size(), 1u); // /dir without value
}

TEST(Zip, SanitizesEntryNames)
{
    EXPECT_EQ(sanitizeEntryName("Readback\\docs\\a.txt"), "Readback/docs/a.txt");
    EXPECT_EQ(sanitizeEntryName("Community/jacinsoft-readback/"), "Community/jacinsoft-readback/");
    EXPECT_EQ(sanitizeEntryName("a//b/./c.txt"), "a/b/c.txt");
    EXPECT_FALSE(sanitizeEntryName("../evil.txt"));
    EXPECT_FALSE(sanitizeEntryName("a/../../evil.txt"));
    EXPECT_FALSE(sanitizeEntryName("/abs.txt"));
    EXPECT_FALSE(sanitizeEntryName("C:\\abs.txt"));
    EXPECT_FALSE(sanitizeEntryName(""));
}

TEST(Zip, ExtractsEntries)
{
    TempDir t;
    mz_zip_archive zw{};
    ASSERT_TRUE(mz_zip_writer_init_heap(&zw, 0, 0));
    const std::string data(100000, 'x');
    ASSERT_TRUE(mz_zip_writer_add_mem(&zw, "Readback\\sub\\a.bin", data.data(), data.size(), MZ_BEST_COMPRESSION));
    ASSERT_TRUE(mz_zip_writer_add_mem(&zw, "dir/", nullptr, 0, MZ_DEFAULT_LEVEL));
    void* buf = nullptr;
    size_t size = 0;
    ASSERT_TRUE(mz_zip_writer_finalize_heap_archive(&zw, &buf, &size));
    mz_zip_writer_end(&zw);

    ZipArchive zip;
    std::string err;
    ASSERT_TRUE(zip.open(buf, size, &err)) << err;
    ASSERT_EQ(zip.entryCount(), 2u);
    EXPECT_EQ(zip.entry(0).name, "Readback/sub/a.bin");
    EXPECT_FALSE(zip.entry(0).isDirectory);
    EXPECT_TRUE(zip.entry(1).isDirectory);
    ASSERT_TRUE(zip.extract(zip.entry(0), t.path / L"out" / L"a.bin", &err)) << err;
    const auto back = readFileBytes(t.path / L"out" / L"a.bin");
    ASSERT_TRUE(back);
    EXPECT_EQ(*back, data);
    mz_free(buf);
}

TEST(Zip, RejectsGarbageAndUnsafeEntries)
{
    ZipArchive zip;
    std::string err;
    const std::string junk(100, 'z');
    EXPECT_FALSE(zip.open(junk.data(), junk.size(), &err));
    EXPECT_FALSE(zip.open(nullptr, 0, &err));

    mz_zip_archive zw{};
    ASSERT_TRUE(mz_zip_writer_init_heap(&zw, 0, 0));
    ASSERT_TRUE(mz_zip_writer_add_mem(&zw, "../evil.txt", "x", 1, MZ_DEFAULT_LEVEL));
    void* buf = nullptr;
    size_t size = 0;
    ASSERT_TRUE(mz_zip_writer_finalize_heap_archive(&zw, &buf, &size));
    mz_zip_writer_end(&zw);
    EXPECT_FALSE(zip.open(buf, size, &err));
    mz_free(buf);
}

TEST(Text, Conversions)
{
    EXPECT_EQ(utf8ToWide("a\xC3\xA9\xF0\x9F\x98\x80"), L"a\u00e9\xD83D\xDE00");
    EXPECT_EQ(wideToUtf8(L"a\u00e9\xD83D\xDE00"), "a\xC3\xA9\xF0\x9F\x98\x80");
    EXPECT_TRUE(samePathText(L"C:\\A\\b\\", L"c:/a/B"));
    EXPECT_FALSE(samePathText(L"C:\\A", L"C:\\B"));
}
