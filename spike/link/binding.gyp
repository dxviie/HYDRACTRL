{
  "targets": [
    {
      "target_name": "abletonlink",
      "sources": ["vendor/package/src/abletonlink.cc"],
      "include_dirs": [
        "<!@(node -p \"require('node-addon-api').include\")",
        "vendor/package/link/include",
        "vendor/package/link/modules/asio-standalone/asio/include"
      ],
      "dependencies": ["<!(node -p \"require('node-addon-api').gyp\")"],
      "cflags!": ["-fno-exceptions"],
      "cflags_cc!": ["-fno-exceptions"],
      "defines": ["NAPI_DISABLE_CPP_EXCEPTIONS", "ASIO_STANDALONE=1"],
      "conditions": [
        ["OS=='mac'", {
          "xcode_settings": {
            "GCC_ENABLE_CPP_EXCEPTIONS": "YES",
            "CLANG_CXX_LIBRARY": "libc++",
            "CLANG_CXX_LANGUAGE_STANDARD": "c++17",
            "MACOSX_DEPLOYMENT_TARGET": "11.0"
          },
          "defines": ["LINK_PLATFORM_MACOSX=1"]
        }],
        ["OS=='win'", {
          "msvs_settings": {
            "VCCLCompilerTool": {
              "ExceptionHandling": 1,
              "AdditionalOptions": ["/std:c++17"]
            }
          },
          "defines": ["LINK_PLATFORM_WINDOWS=1", "_WIN32_WINNT=0x0601", "NOMINMAX"],
          "libraries": ["ws2_32.lib", "iphlpapi.lib", "winmm.lib"]
        }],
        ["OS=='linux'", {
          "cflags_cc": ["-std=c++17", "-pthread"],
          "ldflags": ["-pthread"],
          "defines": ["LINK_PLATFORM_LINUX=1"]
        }]
      ]
    }
  ]
}
