import assert from "node:assert/strict"
import test from "node:test"
import axios from "axios"
import { TweetCollectorService } from "../dist/services/TweetCollectorService.js"

function setup(t) {
  const saved = process.env
  process.env = { ...saved, TWITTER_API_KEY: "old", X_READ_ORIGIN: "", X_READ_KEY: "" }
  t.after(() => { process.env = saved })
  t.mock.method(globalThis, "setTimeout", fn => queueMicrotask(fn))
  return t.mock.method(axios, "get", async (url, options) => {
    if (url.includes("last_tweets")) {
      const text = new URL(url).host
      return { data: { data: { tweets: [{ id: "42", text }] } } }
    }
    return { data: { tweets: [{ text: "a reply", author: { userName: "alice" } }] } }
  })
}

test("cached observations belong to the selected collector", async t => {
  const request = setup(t)
  const legacy = new TweetCollectorService()
  await legacy.perceive("bob")
  process.env.X_READ_ORIGIN = "https://read.example/"
  process.env.X_READ_KEY = "new"
  const collector = new TweetCollectorService()
  const result = await collector.perceive("bob")
  assert.equal(result.tweet.text, "read.example")
  assert.equal(result.replies[0].author, "alice")
  assert.deepEqual(await collector.perceive("bob"), result)
  assert.equal(request.mock.callCount(), 4)
  const calls = request.mock.calls.slice(2).map(c => c.arguments)
  assert.deepEqual(calls.map(([url]) => url), [
    "https://read.example/twitter/user/last_tweets",
    "https://read.example/twitter/tweet/replies/v2",
  ])
  for (const [, options] of calls) {
    assert.equal(options.headers["X-API-Key"], "new")
    assert.equal(options.maxRedirects, 0)
  }
  assert.equal(calls[1][1].params.tweetId, "42")
  assert.equal(calls[1][1].params.queryType, "Latest")
})

test("an incomplete or unsafe override fails before making requests", t => {
  const request = setup(t)
  for (const [origin, key] of [
    ["", "new"], ["https://read.example", ""], ["http://read.example", "new"],
    ["https://user@host.example", "new"], ["https://host.example/auth", "new"],
  ]) {
    process.env.X_READ_ORIGIN = origin
    process.env.X_READ_KEY = key
    assert.throws(() => new TweetCollectorService(), /X_READ/)
  }
  assert.equal(request.mock.callCount(), 0)
})

test("an ignored limit cannot cause extra reply requests", async t => {
  const request = setup(t)
  request.mock.mockImplementation(async url => {
    if (url.includes("last_tweets")) {
      const tweets = Array.from({ length: 8 }, (_, i) => ({ text: "post", id: String(i) }))
      return { data: { data: { tweets } } }
    }
    return { data: { tweets: [] } }
  })
  assert.deepEqual(await new TweetCollectorService().perceive("charlie"), { tweet: null, replies: [] })
  assert.equal(request.mock.callCount(), 4)
})
