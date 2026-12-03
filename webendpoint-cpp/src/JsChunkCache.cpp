/*
PrivMX Web Endpoint.
Copyright © 2026 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

#include "JsChunkCache.hpp"

#include <emscripten.h>
#include <emscripten/val.h>

#include <Pson/BinaryString.hpp>
#include <iostream>
#include <stdexcept>

#include "AsyncEngine.hpp"

using namespace privmx::webendpoint;
using namespace privmx::endpoint;

// clang-format off
EM_JS(void, chunk_cache_caller, (emscripten::EM_VAL method_handle, emscripten::EM_VAL args_handle, int bindId, int promise_id), {
    const method = Emval.toValue(method_handle);
    const args = Emval.toValue(args_handle);
    Promise.resolve()
        .then(() => window.chunkCacheBinder[bindId][method](...args))
        .then(response => {
            Module.ccall('AsyncEngine_onSuccess', null, ['number', 'number'],
                [promise_id, Emval.toHandle({status: 1, data: response ?? null, error: ""})]);
        })
        .catch(error => {
            Module.ccall('AsyncEngine_onError', null, ['number', 'number'],
                [promise_id, Emval.toHandle(String(error))]);
        });
});
// clang-format on

namespace {

// Runs `method` on the JavaScript cache and waits for it. `data`, when given, is copied into a
// Uint8Array on the main thread while this worker waits, so the C++ buffer outlives the copy.
Poco::Dynamic::Var callJs(int bindId, const char* method, const std::string& key, const core::Buffer* data) {
    auto ftr = AsyncEngine::getInstance()->callJsAsync(
        [&](int id) {
            emscripten::val args = emscripten::val::array();
            args.call<void>("push", emscripten::val::u8string(key.c_str()));
            if (data) {
                emscripten::val view{emscripten::typed_memory_view(data->size(), (const uint8_t*)data->data())};
                emscripten::val copy = emscripten::val::global("Uint8Array").new_(data->size());
                copy.call<void>("set", view);
                args.call<void>("push", copy);
            }
            chunk_cache_caller(emscripten::val::u8string(method).as_handle(), args.as_handle(), bindId, id);
        },
        ThreadTarget::Main);
    const auto result = ftr.get().extract<Poco::JSON::Object::Ptr>();
    if (result->getValue<int>("status") < 0) {
        throw std::runtime_error("chunk cache: " + result->optValue<std::string>("error", "unknown error"));
    }
    return result->get("data");
}

}  // namespace

std::optional<core::Buffer> JsChunkCache::get(const std::string& key) {
    const auto data = callJs(_bindId, "get", key, nullptr);
    if (data.isEmpty()) return std::nullopt;
    return core::Buffer::from(data.extract<Pson::BinaryString>());
}

void JsChunkCache::put(const std::string& key, const core::Buffer& data) {
    callJs(_bindId, "put", key, &data);
}

void JsChunkCache::del(const std::string& key) {
    callJs(_bindId, "del", key, nullptr);
}

std::optional<core::Buffer> TieredChunkCache::get(const std::string& key) {
    if (auto hit = _memory->get(key)) return hit;
    try {
        auto hit = _persistent->get(key);
        if (hit) _memory->put(key, *hit);
        return hit;
    } catch (const std::exception& e) {
        std::cerr << "[chunk cache] get failed, reading from PrivMX Bridge: " << e.what() << std::endl;
        return std::nullopt;
    }
}

void TieredChunkCache::put(const std::string& key, const core::Buffer& data) {
    _memory->put(key, data);
    try {
        _persistent->put(key, data);
    } catch (const std::exception& e) {
        std::cerr << "[chunk cache] put failed: " << e.what() << std::endl;
    }
}

void TieredChunkCache::del(const std::string& key) {
    _memory->del(key);
    try {
        _persistent->del(key);
    } catch (const std::exception& e) {
        std::cerr << "[chunk cache] del failed: " << e.what() << std::endl;
    }
}
