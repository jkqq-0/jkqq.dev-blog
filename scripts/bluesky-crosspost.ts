/**
 * Cross-posts newly published pages to Bluesky. Runs in CI after `npx quartz build` + deploy.
 *
 *   npx tsx scripts/bluesky-crosspost.ts [--dry-run]
 *
 * Env: BSKY_IDENTIFIER (handle or DID), BSKY_APP_PASSWORD, BSKY_SERVICE (default https://bsky.social)
 *
 * The built content index decides what's published (drafts and ignored files are already excluded).
 * Frontmatter controls each page:
 *   bluesky: "custom message"   use this text instead of the folder's default message
 *   bluesky: false              never cross-post this page
 *   bluesky_post: <url>         written by this script once posted; pages with it are skipped
 *
 * Commit the write-backs with a `Bluesky-Crosspost: true` trailer so they aren't counted as edits
 * (see quartz/plugins/transformers/lastmod.ts).
 */
import fs from "fs/promises"
import path from "path"
import { execFile } from "child_process"
import { promisify } from "util"
import matter from "gray-matter"
import { AtpAgent, AtUri, BlobRef, RichText } from "@atproto/api"

const BASE_URL = "https://jkqq.dev"
const CONTENT_DIR = "content"
const PUBLIC_DIR = "public"
// pages first committed before this are grandfathered in and never cross-posted
const GRANDFATHER_BEFORE = new Date("2026-12-12T09:10:00Z")
// default message per top-level folder; pages in other folders are never cross-posted
const DEFAULT_MESSAGES: Record<string, (page: IndexEntry) => string> = {
  Posts: () => "I wrote something! Go read it.",
  Notes: () => "Just made a quick read.",
}
const MAX_GRAPHEMES = 300
const CARD_DESCRIPTION_LENGTH = 200
const MAX_THUMB_BYTES = 1_000_000

interface IndexEntry {
  slug: string
  filePath: string
  title: string
  content: string
}

interface Page extends IndexEntry {
  url: string
  sourcePath: string
  message: string
}

const execFileAsync = promisify(execFile)

async function firstCommitTime(file: string): Promise<Date | undefined> {
  const { stdout } = await execFileAsync("git", ["log", "--follow", "--format=%ct", "--", file])
  const timestamps = stdout.trim().split("\n").filter(Boolean)
  const oldest = timestamps[timestamps.length - 1]
  return oldest ? new Date(Number(oldest) * 1000) : undefined
}

async function findPagesToPost(): Promise<Page[]> {
  const index: Record<string, IndexEntry> = JSON.parse(
    await fs.readFile(path.join(PUBLIC_DIR, "static", "contentIndex.json"), "utf8"),
  )
  const pages: Page[] = []
  for (const entry of Object.values(index)) {
    const defaultMessage = DEFAULT_MESSAGES[entry.filePath.split("/")[0]]
    if (!defaultMessage) continue

    const sourcePath = path.join(CONTENT_DIR, entry.filePath)
    const frontmatter = matter(await fs.readFile(sourcePath, "utf8")).data
    if (frontmatter.bluesky_post || frontmatter.bluesky === false) continue

    // files not yet committed (local runs) count as new
    const added = await firstCommitTime(sourcePath)
    if (added && added < GRANDFATHER_BEFORE) continue

    const custom = typeof frontmatter.bluesky === "string" ? frontmatter.bluesky.trim() : ""
    pages.push({
      ...entry,
      url: `${BASE_URL}/${encodeURI(entry.slug)}`,
      sourcePath,
      message: custom || defaultMessage(entry),
    })
  }
  return pages
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : max)}…`
}

// the frontmatter write-back can be lost (e.g. `quartz sync` merges with `-X ours`), so also
// treat any recent post linking to the page as already posted
async function recentlyPostedLinks(agent: AtpAgent, did: string): Promise<Map<string, string>> {
  const { data } = await agent.getAuthorFeed({ actor: did, limit: 100, filter: "posts_no_replies" })
  const links = new Map<string, string>()
  for (const { post } of data.feed) {
    if (post.author.did !== did) continue
    const embed = (post.record as { embed?: { external?: { uri?: string } } }).embed
    if (embed?.external?.uri) links.set(embed.external.uri, post.uri)
  }
  return links
}

async function uploadThumb(agent: AtpAgent, slug: string): Promise<BlobRef | undefined> {
  try {
    const image = await fs.readFile(path.join(PUBLIC_DIR, `${slug}-og-image.webp`))
    if (image.byteLength > MAX_THUMB_BYTES) return undefined
    const { data } = await agent.uploadBlob(image, { encoding: "image/webp" })
    return data.blob
  } catch {
    return undefined
  }
}

async function recordPost(page: Page, postUri: string) {
  const { host, rkey } = new AtUri(postUri)
  const line = `bluesky_post: https://bsky.app/profile/${host}/post/${rkey}`
  const raw = await fs.readFile(page.sourcePath, "utf8")
  // insert right after the opening fence, a line that's rarely edited, so merges keep it
  const updated = /^---\r?\n/.test(raw)
    ? raw.replace(/^---(\r?\n)/, `---$1${line}$1`)
    : `---\n${line}\n---\n${raw}`
  await fs.writeFile(page.sourcePath, updated)
}

async function main() {
  const dryRun = process.argv.includes("--dry-run")
  const pages = await findPagesToPost()
  if (pages.length === 0) {
    console.log("No new pages to cross-post.")
    return
  }

  if (dryRun) {
    for (const page of pages) {
      const rt = new RichText({ text: page.message })
      const tooLong = rt.graphemeLength > MAX_GRAPHEMES ? ` (TOO LONG: ${rt.graphemeLength})` : ""
      console.log(`[dry run] ${page.filePath}${tooLong}\n  ${page.message}\n  -> ${page.url}`)
    }
    return
  }

  const { BSKY_IDENTIFIER, BSKY_APP_PASSWORD, BSKY_SERVICE } = process.env
  if (!BSKY_IDENTIFIER || !BSKY_APP_PASSWORD) {
    throw new Error("BSKY_IDENTIFIER and BSKY_APP_PASSWORD must be set")
  }
  const agent = new AtpAgent({ service: BSKY_SERVICE || "https://bsky.social" })
  await agent.login({ identifier: BSKY_IDENTIFIER, password: BSKY_APP_PASSWORD })
  const did = agent.session!.did
  const alreadyPosted = await recentlyPostedLinks(agent, did)

  let failures = 0
  for (const page of pages) {
    try {
      const existing = alreadyPosted.get(page.url)
      if (existing) {
        await recordPost(page, existing)
        console.log(`Already posted ${page.filePath}, recorded ${existing}`)
        continue
      }

      const rt = new RichText({ text: page.message })
      if (rt.graphemeLength > MAX_GRAPHEMES) {
        throw new Error(`message is ${rt.graphemeLength} characters (max ${MAX_GRAPHEMES})`)
      }
      await rt.detectFacets(agent)

      const { uri } = await agent.post({
        text: rt.text,
        facets: rt.facets,
        langs: ["en"],
        embed: {
          $type: "app.bsky.embed.external",
          external: {
            uri: page.url,
            title: page.title,
            description: truncate(page.content, CARD_DESCRIPTION_LENGTH),
            thumb: await uploadThumb(agent, page.slug),
          },
        },
      })
      await recordPost(page, uri)
      console.log(`Posted ${page.filePath}: ${uri}`)
    } catch (err) {
      failures++
      console.error(`Failed to cross-post ${page.filePath}:`, err)
    }
  }
  if (failures > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
