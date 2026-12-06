import { hasErrors, lintOutreach } from "./outreach-lint"

/** Shown inside the draft so the user can see the instruction. Not a model rewrite. */
export const LOCAL_NOTE_MARK = "[本机备注，发出前请删掉。没有模型密钥，句子没有自动改写。]"

const DROP_FROM_LETTER: RegExp[] = [
  /\bFOB\b|\bCIF\b|\bCFR\b|\bEXW\b|\bDDP\b/i,
  /(US\$|USD|RMB|CNY|¥|\$|€)\s?\d|\d\s?(USD|RMB|CNY|dollars?)\b/i,
  /\bper\s+(m2|m²|sqm|square meter|sheet|piece|pc|container)\b/i,
  /\b(price list|quotation|quote|unit price|best price|discount)\b/i,
  /\b(credit terms?|payment terms?|open account|\bOA\b|\bT\/T\b|\bL\/C\b|deposit|net\s?\d+)\b/i,
  /\b(lead time|delivery time|ready in|within\s+\d+\s+days|\d+\s+days\s+(delivery|lead))\b/i,
  /\b\d+\s*days\b/i,
  /报价|价格|单价|美元|美金|交期|交货|定金|账期/,
  /\d+\s*天/,
]

export function assertInstruction(instruction: string): string {
  const text = instruction.trim()
  if (!text) throw new Error("指令不能为空")
  if (text.length > 4000) throw new Error("指令不能超过 4000 字")
  return text
}

export function stripLocalNote(body: string): string {
  const at = body.indexOf(LOCAL_NOTE_MARK)
  if (at < 0) return body.trim()
  return body.slice(0, at).trim()
}

function sentences(text: string): string[] {
  return text
    .split(/\n+|(?<=[。！？!?])\s+|(?<=\.)\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function commercial(part: string): boolean {
  return DROP_FROM_LETTER.some((pattern) => pattern.test(part))
}

/** Keep the instruction visible, but never copy price, FOB, or lead-time wording into the letter. */
export function instructionForLetter(instruction: string): { kept: string; droppedCommercial: boolean } {
  const kept: string[] = []
  let droppedCommercial = false
  for (const part of sentences(instruction)) {
    if (commercial(part)) {
      droppedCommercial = true
      continue
    }
    kept.push(part)
  }
  return { kept: kept.join(" "), droppedCommercial }
}

export function fallbackReplyLetter(signature: string): string {
  const lines = [
    "Hello,",
    "",
    "Thank you for writing back. I need four points before I prepare anything further: the specification, the quantity, the use, and the destination port.",
  ]
  const sign = signature.trim()
  if (sign) lines.push("", sign)
  return lines.join("\n")
}

function noteBlock(kept: string): string {
  const line = kept ? `你的指令：${kept}` : "这条指令不能写进给客户的信，已留在页面提示里。"
  const block = `${LOCAL_NOTE_MARK}\n${line}`
  const issues = lintOutreach({ subject: "Check", body: block, channel: "whatsapp" })
  if (hasErrors(issues) === 0) return block
  return `${LOCAL_NOTE_MARK}\n这条指令不能写进给客户的信，已留在页面提示里。`
}

export function localRewrite(input: {
  subject: string
  body: string
  instruction: string
  signature?: string
  fillEmpty?: boolean
}): { subject: string; body: string; mode: "local"; droppedCommercial: boolean; notice: string } {
  const instruction = assertInstruction(input.instruction)
  const { kept, droppedCommercial } = instructionForLetter(instruction)
  const stripped = stripLocalNote(input.body)
  const letter = stripped || (input.fillEmpty ? fallbackReplyLetter(input.signature ?? "") : "")
  const body = [letter, noteBlock(kept)].filter(Boolean).join("\n\n")
  const notice = droppedCommercial
    ? "没有配置模型密钥。指令已记在这一封草稿里；其中的价格、FOB 或交期没有写进信。不会自动发送。"
    : "没有配置模型密钥。这一版只把你的指令记在草稿里，没有改写句子。不会自动发送。"
  return { subject: input.subject, body, mode: "local", droppedCommercial, notice }
}
