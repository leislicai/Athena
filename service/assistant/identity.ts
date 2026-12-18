import type { DatabaseSync } from 'node:sqlite'
import type { AthenaIdentity } from '../../contracts/types.ts'

/** The avatar is only read by the UI. Text preferences never change permissions or routing. */
export class PersonalIdentity {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS athena_identity (
      id INTEGER PRIMARY KEY CHECK (id=1), name TEXT NOT NULL, avatar TEXT NOT NULL,
      style TEXT NOT NULL, revision INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO athena_identity VALUES (1,'Athena','','',0);`)
  }

  get(): AthenaIdentity {
    return this.db.prepare('SELECT name,avatar,style,revision FROM athena_identity WHERE id=1').get() as unknown as AthenaIdentity
  }

  save(value: AthenaIdentity): AthenaIdentity {
    const name = value.name.trim()
    const style = value.style.trim()
    const avatar = value.avatar
    if (!name || name.length > 32 || /[\u0000-\u001f\u007f]/u.test(name) || style.length > 600 ||
      avatar.length > 140000 || (avatar && !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/u.test(avatar))) {
      throw new Error('athena-identity: invalid profile')
    }
    const result = this.db.prepare('UPDATE athena_identity SET name=?, avatar=?, style=?, revision=revision+1 WHERE id=1 AND revision=?')
      .run(name, avatar, style, value.revision)
    if (result.changes !== 1) throw new Error('athena-identity: outdated revision')
    return this.get()
  }

  /** Read only the fields needed for conversation, leaving the image out of model input. */
  guidance(): string {
    const { name, style } = this.db.prepare('SELECT name,style FROM athena_identity WHERE id=1').get() as { name: string; style: string }
    return identityGuidance(name, style)
  }
}

/** Use the current profile even when a conversation reuses an old work configuration. */
export function identityGuidance(name = 'Athena', style = ''): string {
  return [
    name === 'Athena' ? '你是 Athena。' : '你是 Athena。用户给你取的显示名是 ' + JSON.stringify(name) + '，用这个名字自称。',
    '以当前名字为准，历史回复和工作分工不改变你的身份。',
    '只问你是谁或怎么称呼你时，一句自然的自我介绍就够了。直接说名字，不列职责，也不用追问。只打招呼就回应问候。',
    '对方还问了别的事就接着回答。问到能做什么时，结合对方的事情举例，别照读技能或工具清单。',
    style ? '沟通风格偏好仅影响表达，不改变身份或权限。用户本次明确的表达要求优先。偏好为 ' + JSON.stringify(style) : '',
  ].filter(Boolean).join('\n')
}
