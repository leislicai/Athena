#!/usr/bin/env python3
"""Verify pinned model assets, then build the arm64 inference library outside Git."""
from pathlib import Path
import argparse
import hashlib
import os
import platform
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
DATA = HERE.parents[1] / ".tooling/personal"
HF = "https://huggingface.co/"
VOICE = HF+"csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/"
# Speech assets are identical to the locked DSH speech-to-text-sensevoice runtime/assets.json.
BLOBS = {
    "speech/model.int8.onnx": ("c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51",VOICE+"model.int8.onnx"),
    "speech/tokens.txt": ("f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc",VOICE+"tokens.txt"),
    "speech/silero_vad.onnx": ("a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28",
        HF+"csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx"),
    "qwen.gguf": ("9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031",
        HF+"Qwen/Qwen3-0.6B-GGUF/resolve/23749fefcc72300e3a2ad315e1317431b06b590a/Qwen3-0.6B-Q8_0.gguf"),
    "sherpa.aar": ("b22c3fc1b6a45666d28892bb2f7694beeb77a8362d7ebd77c1a5431ec9435471",
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-static-link-onnxruntime-1.13.8.aar"),
    "kotlin.jar": ("6558a3d233da56a20934b32159f9db5f86ed5816ef098f78a2c223dc6abb79dd",
        "https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-stdlib/2.2.21/kotlin-stdlib-2.2.21.jar"),
    "llama.tar.gz": ("465e43815931895942fb374224768f7d86ef2c5d77f9a30b8eeec39e1c1533ee",
        "https://codeload.github.com/ggml-org/llama.cpp/tar.gz/refs/tags/b6760")
}
BALANCED_SOURCE = {
    "qwen17-verified.gguf": ("061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a",
        "https://modelscope.cn/models/Qwen/Qwen3-1.7B-GGUF/resolve/dc80e1956e7551cd4aa5309c914e767b69188639/Qwen3-1.7B-Q8_0.gguf")
}
QUANTIZED = "57b8f39ce432d630eabb749fa5535281d72e8907b0f74d1e8a5147979ec7be8e"
TOOLS = {
    "ndk.zip": ("0d4599e8bbf1a1668a0d51a541729b2246360f350018a2081d0b302dbb594f2a", "https://dl.google.com/android/repository/android-ndk-r28c-darwin.zip"),
    "cmake.zip": ("f6a1f9e93383e04e80ff9c9acf5fac8f2ae35190c261cf63825fb0d88802b2c2",
        "https://dl.google.com/android/repository/cmake-3.31.5-darwin.zip")
}

def run(*args):
    subprocess.run(list(map(str,args)),cwd=DATA,check=True)

def verified(path, expected):
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()==expected

def fetch(items,download):
    for name,(checksum,url) in items.items():
        file=DATA/name
        if not verified(file,checksum):
            if not download:
                raise SystemExit(f"{name} is missing or invalid. Run prepare.py --download")
            file.parent.mkdir(parents=True,exist_ok=True)
            tmp=file.with_suffix(file.suffix+".partial")
            flags=["curl","-fLSs","--proto","=https","--retry","6","--retry-all-errors","--connect-timeout",
                   "20","--max-time","2400","-o",tmp]
            if not verified(tmp,checksum):
                if tmp.is_file() and tmp.stat().st_size:
                    try:
                        run(*flags,"-C","-",url)
                    except subprocess.CalledProcessError as err:
                        if err.returncode not in (22,33,36):
                            raise
                if not verified(tmp,checksum):
                    run(*flags,url)
            if not verified(tmp,checksum):
                raise SystemExit(f"Hash mismatch: {name}")
            tmp.replace(file)
        print(f"verified {name} ({file.stat().st_size:,} bytes)")

def native(download):
    ndk=Path(os.getenv("ANDROID_NDK_HOME",DATA/"android-ndk-r28c"))
    cmake=Path(os.getenv("ATHENA_CMAKE_HOME",DATA/"cmake"))
    for name,home,check in [("ndk.zip",ndk,"build/cmake/android.toolchain.cmake"),("cmake.zip",cmake,"bin/cmake")]:
        if not (home/check).is_file():
            if platform.system()!="Darwin":
                raise SystemExit("Set ANDROID_NDK_HOME and ATHENA_CMAKE_HOME to local SDK tools")
            fetch({name:TOOLS[name]},download)
            home.mkdir(exist_ok=True)
            run("unzip","-oq",name,"-d",home.parent if name=="ndk.zip" else home)
    source=DATA/"llama.cpp-b6760"
    if not (source/"include/llama.h").exists():
        run("tar","-xzf","llama.tar.gz")
    out=DATA/"native-build"
    run(cmake/"bin/cmake","-S",HERE/"native","-B",out,"-G","Ninja",
        f"-DCMAKE_MAKE_PROGRAM={cmake}/bin/ninja",f"-DLLAMA_SOURCE={source}","-DCMAKE_BUILD_TYPE=Release",
        f"-DCMAKE_TOOLCHAIN_FILE={ndk}/build/cmake/android.toolchain.cmake",
        "-DANDROID_ABI=arm64-v8a","-DANDROID_PLATFORM=android-26","-DANDROID_STL=c++_static",
        "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON")
    run(cmake/"bin/cmake","--build",out,"--target","athena_llm","--parallel","4")
    target=DATA/"jni/arm64-v8a/libathena_llm.so"
    target.parent.mkdir(parents=True,exist_ok=True)
    strip=next((ndk/"toolchains/llvm/prebuilt").glob("*/bin/llvm-strip"))
    run(strip,"--strip-unneeded",out/"libathena_llm.so","-o",target)

def balanced_weight(download):
    target=DATA/"qwen17-q5.gguf"
    if verified(target,QUANTIZED):
        print("verified 1.7B Q5_K_M", target.stat().st_size)
        return
    fetch(BALANCED_SOURCE,download)
    cmake=Path(os.getenv("ATHENA_CMAKE_HOME",DATA/"cmake"))
    build=DATA/"host-tools"
    run(cmake/"bin/cmake","-S",DATA/"llama.cpp-b6760","-B",build,"-G","Ninja",
        f"-DCMAKE_MAKE_PROGRAM={cmake}/bin/ninja","-DCMAKE_BUILD_TYPE=Release","-DLLAMA_BUILD_TESTS=OFF",
        "-DLLAMA_BUILD_SERVER=OFF","-DLLAMA_BUILD_EXAMPLES=OFF","-DLLAMA_BUILD_TOOLS=ON","-DLLAMA_CURL=OFF",
        "-DGGML_METAL=OFF","-DGGML_BLAS=OFF","-DGGML_OPENMP=OFF","-DGGML_CCACHE=OFF","-DBUILD_SHARED_LIBS=OFF")
    run(cmake/"bin/cmake","--build",build,"--target","llama-quantize","--parallel","4")
    tmp=DATA/"balanced-building.gguf"
    run(build/"bin/llama-quantize","--allow-requantize",DATA/"qwen17-verified.gguf",tmp,"Q5_K_M","4")
    if not verified(tmp,QUANTIZED):
        raise SystemExit("Quantization differs from verified arm64 macOS build. Use the lite profile or verify the toolchain.")
    tmp.replace(target)

def assets(balanced=True):
    for name in BLOBS:
        if name.startswith("speech/"):
            rel="voice/"+Path(name).name
        elif name=="qwen.gguf":
            rel="llm/"+name
            if balanced:
                name="qwen17-q5.gguf"
        else:
            continue
        target=DATA/("assets-balanced" if balanced else "assets")/rel
        target.parent.mkdir(parents=True,exist_ok=True)
        if target.is_file() and target.samefile(DATA/name):
            continue
        if target.exists():
            target.unlink()
        try:
            os.link(DATA/name,target)
        except OSError:
            shutil.copy2(DATA/name,target)

def fixture():
    # Isolated instrumentation APK only. Never copy synthetic audio into the personal app.
    dest=DATA/"samples/voice-test.pcm"
    dest.parent.mkdir(parents=True,exist_ok=True)
    if not dest.exists() or dest.stat().st_size<48000:
        wav=DATA/"spoken-test.aiff"
        run("say","-v","Tingting","-r","178","-o",wav,"请帮我整理本周的工作计划，明天下午三点开会。")
        run("ffmpeg","-loglevel","error","-i",wav,"-ac","1","-ar","16000","-f","s16le","-y",dest)
    if dest.stat().st_size<48000:
        raise SystemExit("Missing 16 kHz single-channel synthetic speech sample")
    for ext,encoder in (("m4a","aac"),("mp3","libmp3lame")):
        compressed=dest.with_name("voice-test."+ext)
        if not compressed.exists() or compressed.stat().st_size<4096:
            run("ffmpeg","-loglevel","error","-f","s16le","-ar","16000","-ac","1","-i",dest,
                "-ar","44100","-ac","2","-c:a",encoder,"-b:a","128k","-y",compressed)
    phrases = {
        "revision": ("Tingting", "请在结尾增加会后跟进清单，保留会议时间。"),
        "en": ("Samantha", "Please prepare the weekly work plan. We have a meeting tomorrow afternoon."),
        "yue": ("Sinji", "聽日下午三點開會，請幫我準備會議資料。"),
        "ja": ("Kyoko", "明日の午後三時に会議があります。会議の資料を準備してください。"),
        "ko": ("Yuna", "내일 오후 세 시에 회의가 있습니다. 회의 자료를 준비해 주세요."),
    }
    for code, (voice, phrase) in phrases.items():
        pcm=dest.with_name("voice-"+code+".pcm")
        if pcm.is_file() and pcm.stat().st_size>48000:
            continue
        sample=DATA/("speech-"+code+".aiff")
        run("say","-v",voice,"-r","175" if code=="revision" else "170","-o",sample,phrase)
        run("ffmpeg","-loglevel","error","-i",sample,"-ac","1","-ar","16000","-f","s16le","-y",pcm)
        if pcm.stat().st_size<48000:
            raise SystemExit(f"Missing or empty synthetic sample for {code}")

if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--download",action="store_true")
    ap.add_argument("--fixture",action="store_true")
    ap.add_argument("--model",choices=["lite","balanced"],default="balanced")
    args=ap.parse_args()
    DATA.mkdir(parents=True,exist_ok=True)
    balanced=args.model=="balanced"
    fetch({k:v for k,v in BLOBS.items() if k!="qwen.gguf" or not balanced},args.download)
    native(args.download)
    if balanced:
        balanced_weight(args.download)
    assets(balanced)
    if args.fixture:
        fixture()
    print("Personal runtime ready.")
