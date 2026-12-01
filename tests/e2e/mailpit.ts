import { required } from './server-settings'

interface MailpitMessage {
  ID: string
  Created: string
  To: { Address: string }[]
}

const timeoutMs = 60_000
const pollMs = 500

/**
 * The plain text of the newest email in the run's Mailpit that is addressed to `address`. With `matching`, it is the newest
 * one whose text matches. It waits up to a minute for such an email to arrive. The person gets several emails in an order the
 * spec does not control, so a spec that needs one of them passes its `matching` pattern.
 */
export async function emailTextTo(address: string, { matching }: { matching?: RegExp } = {}): Promise<string> {
  const mailpitUrl = required('AXIS_E2E_MAILPIT_URL', 'the address of the Mailpit API')
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const list = await fetch(`${mailpitUrl}/api/v1/messages?limit=1000`)
    if (!list.ok) throw new Error(`Listing the emails in Mailpit failed with HTTP ${list.status}.`)
    const { messages } = (await list.json()) as { messages: MailpitMessage[] }
    const newest = messages
      .filter((candidate) => candidate.To.some((to) => to.Address === address))
      .sort((a, b) => Date.parse(b.Created) - Date.parse(a.Created))
    for (const message of newest) {
      const text = await messageText(mailpitUrl, message.ID)
      if (matching === undefined || matching.test(text)) return text
    }
    if (Date.now() >= deadline) {
      const reason = matching === undefined ? '' : ' with the expected text'
      throw new Error(`No email to ${address}${reason} reached Mailpit within ${timeoutMs / 1000} seconds.`)
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}

async function messageText(mailpitUrl: string, id: string): Promise<string> {
  const response = await fetch(`${mailpitUrl}/api/v1/message/${id}`)
  if (!response.ok) throw new Error(`Reading the email ${id} in Mailpit failed with HTTP ${response.status}.`)
  return ((await response.json()) as { Text: string }).Text
}
