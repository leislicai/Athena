#include <jni.h>
#include "llama.h"
#include <algorithm>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

// One text-only context per request. No files other than the verified private model,
// external tools, network calls, persisted KV cache or sharing between conversations.
namespace {
std::once_flag init;
void silent(enum ggml_log_level, const char *, void *) {}
struct Callback {
    JNIEnv *env;
    jobject sink;
    jmethodID push, cancelled;
    bool stopped() const {
        return env->ExceptionCheck() || env->CallBooleanMethod(sink, cancelled) || env->ExceptionCheck();
    }
    bool send(const char *b, int n) const {
        auto a = env->NewByteArray(n);
        if (!a) return false;
        env->SetByteArrayRegion(a, 0, n, reinterpret_cast<const jbyte *>(b));
        if (!env->ExceptionCheck()) env->CallVoidMethod(sink, push, a);
        env->DeleteLocalRef(a);
        return !env->ExceptionCheck();
    }
};

int generate(const std::string &file, const std::string &prompt, int limit, const Callback &cb) {
    std::call_once(init, [] { llama_log_set(silent, nullptr); llama_backend_init(); });
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    mp.use_mmap = true;
    std::unique_ptr<llama_model, decltype(&llama_model_free)> model(
        llama_model_load_from_file(file.c_str(), mp), llama_model_free);
    if (!model) return -1;
    if (cb.stopped()) return -2;
    auto vocab = llama_model_get_vocab(model.get());
    constexpr int contextSize = 4096;
    std::vector<llama_token> ids(contextSize);
    int n = llama_tokenize(vocab, prompt.data(), (int)prompt.size(), ids.data(),
                            contextSize, false, true);
    if (n <= 0 || n > contextSize - 128) return -3;
    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = contextSize;
    cp.n_threads = 3;
    cp.n_threads_batch = 3;
    cp.n_batch = 128;
    cp.n_ubatch = 128;
    std::unique_ptr<llama_context, decltype(&llama_free)> ctx(llama_init_from_model(model.get(), cp), llama_free);
    if (!ctx) return -1;
    for (int i=0; i<n; i+=128) {
        if (cb.stopped()) return -2;
        if (llama_decode(ctx.get(), llama_batch_get_one(ids.data()+i, std::min(n-i, 128))) != 0) return -4;
    }
    std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(
        llama_sampler_chain_init(llama_sampler_chain_default_params()), llama_sampler_free);
    if (!sampler) return -4;
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_penalties(96, 1.10f, 0.f, 0.f));
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_top_k(20));
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_top_p(0.88f, 1));
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_temp(0.48f));
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_dist(1729));
    for (int step=0; step<std::min(contextSize-n, limit); ++step) {
        if (cb.stopped()) return -2;
        llama_token token=llama_sampler_sample(sampler.get(),ctx.get(),-1);
        if (llama_vocab_is_eog(vocab,token)) return step;
        char piece[4096];
        int bytes=llama_token_to_piece(vocab, token, piece, sizeof(piece), 0, false);
        if (bytes<0 || (bytes && !cb.send(piece,bytes))) return -4;
        if (llama_decode(ctx.get(),llama_batch_get_one(&token,1))!=0) return -4;
    }
    return -5; // Valid partial response. Show an explicit length limit.
}
}

extern "C" JNIEXPORT jint JNICALL Java_cn_athena_mobile_OfflineModel_infer(
        JNIEnv *env, jclass, jstring path, jbyteArray bytes, jint limit, jobject sink) {
    try {
        if (!path || !bytes || !sink || limit<1 || limit>1536) return -4;
        auto cls=env->GetObjectClass(sink);
        Callback cb{env,sink,env->GetMethodID(cls,"push","([B)V"),env->GetMethodID(cls,"cancelled","()Z")};
        if (!cb.push || !cb.cancelled) return -4;
        const char *raw=env->GetStringUTFChars(path,nullptr);
        if (!raw) return -1;
        std::string file(raw);
        env->ReleaseStringUTFChars(path,raw);
        int n=env->GetArrayLength(bytes);
        if (n>131072) return -3;
        std::string prompt(n,'\0');
        env->GetByteArrayRegion(bytes,0,n,reinterpret_cast<jbyte *>(prompt.data()));
        if (env->ExceptionCheck()) return -4;
        return generate(file,prompt,limit,cb);
    } catch (...) { return -4; }
}
