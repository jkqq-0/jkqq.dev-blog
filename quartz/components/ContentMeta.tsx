import { Date, getDate } from "./Date"
import { QuartzComponentConstructor, QuartzComponentProps } from "./types"
import readingTime from "reading-time"
import { classNames } from "../util/lang"
import { i18n } from "../i18n"
import { JSX } from "preact"
import style from "./styles/contentMeta.scss"

interface ContentMetaOptions {
  /**
   * Whether to display reading time
   */
  showReadingTime: boolean
  showComma: boolean
  /**
   * GitHub repo ("owner/name") and branch; when set, shows the edit count linked to the file's commit history
   */
  githubHistory?: { repo: string; branch: string }
}

const defaultOptions: ContentMetaOptions = {
  showReadingTime: true,
  showComma: true,
}

export default ((opts?: Partial<ContentMetaOptions>) => {
  // Merge options with defaults
  const options: ContentMetaOptions = { ...defaultOptions, ...opts }

  function ContentMetadata({ cfg, fileData, displayClass }: QuartzComponentProps) {
    const text = fileData.text

    if (text) {
      const segments: (string | JSX.Element)[] = []

      if (fileData.dates) {
        segments.push(<Date date={getDate(cfg, fileData)!} locale={cfg.locale} />)
      }

      // Display reading time if enabled
      if (options.showReadingTime) {
        const { minutes, words: _words } = readingTime(text)
        const displayedTime = i18n(cfg.locale).components.contentMeta.readingTime({
          minutes: Math.ceil(minutes),
        })
        segments.push(<span>{displayedTime}</span>)
      }

      // edits = commits after the one that added the file
      const edits = (fileData.gitHistory?.commits ?? 0) - 1
      if (options.githubHistory && fileData.gitHistory && edits > 0) {
        const { repo, branch } = options.githubHistory
        const encodedPath = fileData.gitHistory.path.split("/").map(encodeURIComponent).join("/")
        segments.push(
          <a
            class="external"
            href={`https://github.com/${repo}/commits/${branch}/${encodedPath}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {edits === 1 ? "1 edit" : `${edits} edits`}
          </a>,
        )
      }

      return (
        <p show-comma={options.showComma} class={classNames(displayClass, "content-meta")}>
          {segments}
        </p>
      )
    } else {
      return null
    }
  }

  ContentMetadata.css = style

  return ContentMetadata
}) satisfies QuartzComponentConstructor
