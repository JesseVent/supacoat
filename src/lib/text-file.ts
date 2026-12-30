const TEXT_MIME = /^text\/|^application\/(.+\+)?(json|xml|yaml|x-yaml|javascript|sql|x-ndjson)\b/i
const TEXT_NAME =
  /\.(md|mdx|markdown|txt|log|csv|tsv|sql|jsonl?|ndjson|ya?ml|toml|xml|html?|css|tsx?|jsx?|py|sh|ini|conf)$/i

/** Storage often labels Markdown, SQL and similar files as binary, so the name counts too. */
export function isTextFile(mimeType: string, fileName: string): boolean {
  return TEXT_MIME.test(mimeType) || TEXT_NAME.test(fileName)
}
