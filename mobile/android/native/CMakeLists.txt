cmake_minimum_required(VERSION 3.22)
project(athena_android LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
foreach(option LLAMA_CURL LLAMA_BUILD_COMMON LLAMA_BUILD_TESTS LLAMA_BUILD_TOOLS
        LLAMA_BUILD_SERVER LLAMA_BUILD_EXAMPLES GGML_NATIVE GGML_OPENMP GGML_LLAMAFILE
        GGML_BACKEND_DL GGML_CPU_ALL_VARIANTS GGML_METAL GGML_BLAS GGML_RPC)
    set(${option} OFF CACHE BOOL "" FORCE)
endforeach()
# b6760 invokes clang directly for its CPU feature probe, without CMake's
# target flags. Keep the same Android target for the probe and compilation.
set(athena_arm_flags "armv8-a")
if(ANDROID AND CMAKE_C_COMPILER_TARGET)
    list(APPEND athena_arm_flags "--target=${CMAKE_C_COMPILER_TARGET}")
endif()
set(GGML_CPU_ARM_ARCH "${athena_arm_flags}" CACHE STRING "" FORCE)
add_subdirectory("${LLAMA_SOURCE}" "llama" EXCLUDE_FROM_ALL)
add_library(athena_llm SHARED inference.cpp)
target_link_libraries(athena_llm PRIVATE llama android log)
target_link_options(athena_llm PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,--exclude-libs,ALL")
