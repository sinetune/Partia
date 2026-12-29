# Source from a Git Bash process. Keep the SDK and all generated files local.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && cygpath -u "$(pwd -W)")"
cd "$root"
work="$root/work/native"
export PATH="$work/tools/llvm-mingw-20261215-ucrt-x86_64/bin:$work/tools/pip/cmake/data/bin:$work/tools/pip/bin:$work/tools:$PATH"
export CC=clang CXX=clang++
export RC=windres
build="$work/out"
