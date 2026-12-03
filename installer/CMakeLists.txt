# Readback installer: pure Win32 + C++20, no Qt, static CRT. The payload (zip of the staged package) is embedded
# as an RCDATA resource and decompressed with miniz.
#   RB_PAYLOAD_ZIP  zip to embed (empty: dev/test installer with an empty payload)
#   RB_VERSION      version shown in the UI and in the uninstall entry
cmake_minimum_required(VERSION 3.25)
cmake_policy(SET CMP0091 NEW)

set(RB_VERSION "0.0.0" CACHE STRING "Version of Readback being installed")
set(RB_PAYLOAD_ZIP "" CACHE FILEPATH "Zip of the package to embed in the installer")
option(RB_BUILD_TESTS "Build the unit tests (downloads GoogleTest)" ON)

# static CRT: the installer must run on a clean machine
set(CMAKE_MSRB_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
project(ReadbackSetup LANGUAGES C CXX RC)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

include(FetchContent)
set(BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(BUILD_FUZZERS OFF CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(INSTALL_PROJECT OFF CACHE BOOL "" FORCE)
FetchContent_Declare(miniz
    URL https://github.com/richgel999/miniz/archive/refs/tags/3.0.2.zip
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
FetchContent_MakeAvailable(miniz)

# version for C++ and for the resource script
string(REGEX MATCHALL "[0-9]+" _parts "${RB_VERSION}")
list(APPEND _parts 0 0 0 0)
list(GET _parts 0 RB_V1)
list(GET _parts 1 RB_V2)
list(GET _parts 2 RB_V3)
list(GET _parts 3 RB_V4)
set(RB_VERSION_STR "${RB_VERSION}")
configure_file(src/ui/version.h.in "${CMAKE_BINARY_DIR}/generated/rb_version.h" @ONLY)

if(RB_PAYLOAD_ZIP)
    file(TO_CMAKE_PATH "${RB_PAYLOAD_ZIP}" RB_PAYLOAD_PATH)
    if(NOT EXISTS "${RB_PAYLOAD_PATH}")
        message(FATAL_ERROR "RB_PAYLOAD_ZIP does not exist: ${RB_PAYLOAD_PATH}")
    endif()
    # file(CONFIGURE) leaves the file alone when the content is the same (no needless resource recompile)
    file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/generated/payload.inc"
        CONTENT "#define RB_HAS_PAYLOAD 1\nIDR_PAYLOAD RCDATA \"${RB_PAYLOAD_PATH}\"\n" @ONLY)
else()
    file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/generated/payload.inc" CONTENT "/* dev build: empty payload */\n" @ONLY)
endif()

# brand assets embedded in the wizard (read-only use of branding/out)
get_filename_component(RB_BRANDING_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../branding/out" ABSOLUTE)
set(RB_BRANDING_FILES
    "${RB_BRANDING_DIR}/readback.ico" "${RB_BRANDING_DIR}/installer-background.png" "${RB_BRANDING_DIR}/installer-banner.png"
    "${RB_BRANDING_DIR}/readback-256.png" "${RB_BRANDING_DIR}/jacinsoft-white-256.png")
foreach(_f ${RB_BRANDING_FILES})
    if(NOT EXISTS "${_f}")
        message(FATAL_ERROR "Brand asset not found: ${_f}")
    endif()
endforeach()
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/generated/branding.inc" CONTENT
"IDI_APP ICON \"${RB_BRANDING_DIR}/readback.ico\"
IDR_IMG_BACKGROUND RCDATA \"${RB_BRANDING_DIR}/installer-background.png\"
IDR_IMG_BANNER RCDATA \"${RB_BRANDING_DIR}/installer-banner.png\"
IDR_IMG_LOGO RCDATA \"${RB_BRANDING_DIR}/readback-256.png\"
IDR_IMG_JACINSOFT RCDATA \"${RB_BRANDING_DIR}/jacinsoft-white-256.png\"
" @ONLY)

function(rb_target_defaults target)
    target_compile_features(${target} PUBLIC cxx_std_20)
    target_compile_definitions(${target} PUBLIC UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
    target_compile_options(${target} PRIVATE $<$<COMPILE_LANGUAGE:CXX>:/W4 /permissive- /utf-8 /Zc:__cplusplus>)
endfunction()

file(GLOB RB_CORE_SOURCES CONFIGURE_DEPENDS src/core/*.cpp src/core/*.h)
add_library(rbsetup_core STATIC ${RB_CORE_SOURCES})
target_include_directories(rbsetup_core PUBLIC src)
target_link_libraries(rbsetup_core PUBLIC miniz)
rb_target_defaults(rbsetup_core)

file(GLOB RB_ENGINE_SOURCES CONFIGURE_DEPENDS src/engine/*.cpp src/engine/*.h)
add_library(rbsetup_engine STATIC ${RB_ENGINE_SOURCES})
target_link_libraries(rbsetup_engine PUBLIC rbsetup_core advapi32 ole32 shell32 shlwapi uuid)
rb_target_defaults(rbsetup_engine)

set(RB_RC src/ui/app.rc)
add_executable(ReadbackSetup WIN32 src/ui/main.cpp src/ui/Wizard.cpp src/ui/Wizard.h src/ui/Imaging.cpp src/ui/Imaging.h
    src/ui/resource.h ${RB_RC})
target_include_directories(ReadbackSetup PRIVATE src/ui "${CMAKE_BINARY_DIR}/generated")
target_link_libraries(ReadbackSetup PRIVATE rbsetup_engine comctl32 uxtheme dwmapi msimg32 windowscodecs)
# the manifest is a resource of app.rc
target_link_options(ReadbackSetup PRIVATE /MANIFEST:NO)
set_source_files_properties(${RB_RC} PROPERTIES OBJECT_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/src/ui/app.manifest;${CMAKE_BINARY_DIR}/generated/payload.inc;${CMAKE_BINARY_DIR}/generated/branding.inc;${RB_BRANDING_FILES};${RB_PAYLOAD_ZIP}")
rb_target_defaults(ReadbackSetup)

if(RB_BUILD_TESTS)
    enable_testing()
    set(INSTALL_GTEST OFF CACHE BOOL "" FORCE)
    FetchContent_Declare(googletest
        URL https://github.com/google/googletest/archive/refs/tags/v1.15.2.zip
        DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
    FetchContent_MakeAvailable(googletest)
    file(GLOB RB_TEST_SOURCES CONFIGURE_DEPENDS tests/*.cpp)
    add_executable(rbsetup_tests ${RB_TEST_SOURCES})
    target_link_libraries(rbsetup_tests PRIVATE rbsetup_engine GTest::gtest_main)
    rb_target_defaults(rbsetup_tests)
    include(GoogleTest)
    gtest_discover_tests(rbsetup_tests DISCOVERY_MODE PRE_TEST DISCOVERY_TIMEOUT 60)
endif()
