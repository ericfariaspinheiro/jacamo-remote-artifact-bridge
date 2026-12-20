import axios from "axios"
import type { Tweet } from "../types/Tweet.js"

const DEFAULT_ORIGIN = "https://api.twitterapi.io"
const POST_LIMIT = 3
const REQUEST_DELAY_MS = 7000

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

type CollectionResult = {
  tweet: Tweet | null
  replies: Tweet[]
}

export class TweetCollectorService {
  private apiKey: string
  private origin = DEFAULT_ORIGIN
  private cache: { username: string; data: CollectionResult } | null = null

  constructor() {
    const origin = process.env.X_READ_ORIGIN?.trim()
    const key = process.env.X_READ_KEY?.trim()
    if (origin || key) {
      if (!key || !origin || !URL.canParse(origin)) {
        throw new Error("Set both X_READ_ORIGIN and X_READ_KEY")
      }
      const url = new URL(origin)
      if (url.protocol !== "https:" || url.pathname !== "/" ||
          url.username || url.password || url.search || url.hash) {
        throw new Error("X_READ_ORIGIN must be a trusted HTTPS origin without a path")
      }
      this.origin = url.origin
      this.apiKey = key
      return
    }

    const apiKey = process.env.TWITTER_API_KEY

    if (!apiKey) {
      throw new Error("TWITTER_API_KEY is not defined")
    }

    this.apiKey = apiKey
  }

  async perceive(username: string): Promise<CollectionResult> {
    if (this.cache?.username === username) {
      console.log(`Using cached Twitter data for ${username}`)
      return this.cache.data
    }

    try {
      const tweetResponse = await axios.get(`${this.origin}/twitter/user/last_tweets`, {
        maxRedirects: 0,
        headers: {
          "X-API-Key": this.apiKey,
        },
        params: {
          userName: username,
          limit: POST_LIMIT,
        },
      })

      const tweets = tweetResponse.data?.data?.tweets ?? []

      if (!tweets.length) {
        return { tweet: null, replies: [] }
      }

      for (const rawTweet of tweets.slice(0, POST_LIMIT)) {
        const tweet: Tweet = {
          id: String(rawTweet.id ?? ""),
          text: this.cleanTweetText(rawTweet.text ?? ""),
          author:
            rawTweet.author?.username ??
            rawTweet.author?.userName ??
            username,
          createdAt: String(rawTweet.createdAt ?? ""),
          likes: Number(rawTweet.likeCount ?? 0),
        }

        if (!tweet.id || !tweet.text) {
          continue
        }

        await sleep(REQUEST_DELAY_MS)

        const repliesResponse = await axios.get(`${this.origin}/twitter/tweet/replies/v2`, {
          maxRedirects: 0,
          headers: {
            "X-API-Key": this.apiKey,
          },
          params: {
            tweetId: tweet.id,
            cursor: "",
            queryType: "Latest",
          },
        })

        const repliesRaw =
          repliesResponse.data?.replies ??
          repliesResponse.data?.tweets ??
          []

        const replies: Tweet[] = repliesRaw
          .filter((reply: any) => reply.text && reply.text.length > 3)
          .map((reply: any, index: number) => ({
            id: String(reply.id ?? index + 1),
            text: this.cleanTweetText(reply.text ?? ""),
            author:
              reply.author?.userName ??
              reply.author?.username ??
              "unknown",
            createdAt: String(reply.createdAt ?? ""),
            likes: Number(reply.likeCount ?? 0),
          }))
          .filter((reply: Tweet) => reply.text.length > 3)

        if (replies.length > 0) {
          const result = { tweet, replies }

          this.cache = {
            username,
            data: result,
          }

          return result
        }
      }

      return { tweet: null, replies: [] }
    } catch (error: unknown) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 429) {
          console.log("Twitter API rate limit reached")
        }

        if (error.response?.status === 410) {
          console.log("Twitter endpoint retired (410). Check X_READ_ORIGIN and X_READ_KEY")
        } else {
          console.log("Twitter API error:", error.response?.status ?? error.code)
        }
      } else {
        console.log("Unknown Twitter collector error:", error)
      }

      if (process.env.USE_MOCK_TWITTER_FALLBACK === "true") {
        console.log("Using mock Twitter data as fallback")
        return this.getMockCollection(username)
      }

      return { tweet: null, replies: [] }
    }
  }

  private cleanTweetText(text: string): string {
    return text
      .replace(/http\S+/g, "")
      .replace(/@\w+/g, "")
      .replace(/\s+/g, " ")
      .trim()
  }

  private getMockCollection(username: string): CollectionResult {
    const createdAt = new Date().toISOString()

    return {
      tweet: {
        id: "mock-tweet-1",
        text: "This is a mock tweet used to validate the remote artifact architecture.",
        author: username,
        createdAt,
        likes: 42,
      },
      replies: [
        {
          id: "mock-reply-1",
          text: "I love this announcement",
          author: "mock_user_1",
          createdAt,
          likes: 12,
        },
        {
          id: "mock-reply-2",
          text: "This is terrible",
          author: "mock_user_2",
          createdAt,
          likes: 7,
        },
        {
          id: "mock-reply-3",
          text: "This is just a factual comment",
          author: "mock_user_3",
          createdAt,
          likes: 3,
        },
      ],
    }
  }
}