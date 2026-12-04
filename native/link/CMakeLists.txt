# Ableton Link's C API (abl_link) as a shared library, which the server loads
# with bun:ffi (src/server/link). scripts/build-link.js fetches Link's sources
# and runs this; see native/link/README.md.
cmake_minimum_required(VERSION 3.16)
project(hydractrl_link CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT LINK_SOURCE_DIR OR NOT EXISTS "${LINK_SOURCE_DIR}/AbletonLinkConfig.cmake")
  message(FATAL_ERROR "LINK_SOURCE_DIR must name a checkout of Ableton/link with its submodules")
endif()

# Ableton::Link: the headers, platform defines and system libraries
include(${LINK_SOURCE_DIR}/AbletonLinkConfig.cmake)

add_library(abl_link SHARED ${LINK_SOURCE_DIR}/extensions/abl_link/src/abl_link.cpp)
target_include_directories(abl_link PRIVATE ${LINK_SOURCE_DIR}/extensions/abl_link/include)
target_link_libraries(abl_link PRIVATE Ableton::Link)
link_pin_win32_winnt(abl_link)
set_target_properties(abl_link PROPERTIES
  # abl_link.h has no export markers
  WINDOWS_EXPORT_ALL_SYMBOLS ON
  # Loaded from the server binary's folder, never linked against
  NO_SONAME ON
)
if(MSVC)
  # One file to ship: no dependency on the Visual C++ runtime being installed
  set_property(TARGET abl_link PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded")
endif()
