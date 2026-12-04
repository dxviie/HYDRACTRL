# Link's C API (abl_link) as a shared library, for bun:ffi
cmake_minimum_required(VERSION 3.16)
project(abl_link_shared CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(LINK_DIR "${CMAKE_CURRENT_SOURCE_DIR}/vendor/package/link")

# Ableton::Link: the headers, platform defines and system libraries
include(${LINK_DIR}/AbletonLinkConfig.cmake)

add_library(abl_link_shared SHARED ${LINK_DIR}/extensions/abl_link/src/abl_link.cpp)
target_include_directories(abl_link_shared PRIVATE ${LINK_DIR}/extensions/abl_link/include)
target_link_libraries(abl_link_shared PRIVATE Ableton::Link)
set_target_properties(abl_link_shared PROPERTIES
  OUTPUT_NAME abl_link
  # abl_link.h has no export markers
  WINDOWS_EXPORT_ALL_SYMBOLS ON
)
