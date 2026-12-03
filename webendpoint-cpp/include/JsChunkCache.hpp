/*
PrivMX Web Endpoint.
Copyright © 2026 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

#ifndef _PRIVMXLIB_WEBENDPOINT_JSCHUNKCACHE_HPP_
#define _PRIVMXLIB_WEBENDPOINT_JSCHUNKCACHE_HPP_

#include <memory>
#include <privmx/endpoint/store/cache/CacheInterface.hpp>

namespace privmx {
namespace webendpoint {

// A chunk cache kept by JavaScript: `window.chunkCacheBinder[bindId]` with `get(key)`,
// `put(key, data)` and `del(key)`, all returning promises; data crosses as Uint8Array.
// The calls block a worker thread until the main thread's promise settles; a rejection throws.
class JsChunkCache : public endpoint::store::CacheInterface {
public:
    explicit JsChunkCache(int bindId) : _bindId(bindId) {}
    std::optional<endpoint::core::Buffer> get(const std::string& key) override;
    void put(const std::string& key, const endpoint::core::Buffer& data) override;
    void del(const std::string& key) override;

private:
    int _bindId;
};

// Memory first, then JavaScript. A hit in memory never leaves WASM; a miss asks JavaScript and keeps
// what it returns in memory. A failing JavaScript cache counts as a miss and never fails a read:
// the cache only saves downloads, and every chunk is checked against its hash anyway.
class TieredChunkCache : public endpoint::store::CacheInterface {
public:
    TieredChunkCache(std::shared_ptr<endpoint::store::CacheInterface> memory,
                     std::shared_ptr<endpoint::store::CacheInterface> persistent)
        : _memory(std::move(memory)), _persistent(std::move(persistent)) {}
    std::optional<endpoint::core::Buffer> get(const std::string& key) override;
    void put(const std::string& key, const endpoint::core::Buffer& data) override;
    void del(const std::string& key) override;

private:
    std::shared_ptr<endpoint::store::CacheInterface> _memory;      // thread-safe (GlobalCache::createMemoryCache)
    std::shared_ptr<endpoint::store::CacheInterface> _persistent;  // called without a lock: JS serializes itself
};

}  // namespace webendpoint
}  // namespace privmx
#endif
