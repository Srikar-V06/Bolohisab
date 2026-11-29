const commands = [
  /^(?:please )?(?:add|create) (?:a )?(?:new )?customer(?: (.+))?$/iu,
  /^(?:naya )?(?:customer|grahak) (?:jodo|jodiye|jodein)(?: (.+))?$/iu,
  /^(?:नया )?ग्राहक (?:जोड़ें|जोड़ो|जोड़िए)(?: (.+))?$/u,
  /^(?:नया )?ग्राहक (.+) (?:जोड़ें|जोड़ो|जोड़िए)$/u,
]

// An empty string means the shopkeeper asked to open the form without saying a name.
export function spokenCustomerName(transcript: string): string | undefined {
  const phrase = transcript.trim().replace(/[.!?।]+$/u, '').trim().replace(/\s+/gu, ' ')
  for (const command of commands) {
    const match = command.exec(phrase)
    if (!match) continue
    const name = (match[1] ?? '').replace(/^(?:named|called)(?: |$)/iu, '')
    if (name === '' || /^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,119}$/u.test(name)) return name
  }
}
