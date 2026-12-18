/**
 * Sidebar navigation glyphs.
 *
 * The navigation glyphs live inline. Athena mounts only the additional
 * shared controls used by the standalone profile in theme/tokens.ts.
 *
 * Each glyph draws on a 16×16 box with the viewBox scaled to the requested size
 * and strokes on `currentColor`, so color follows the navigation item.
 * @module @deepseek-ai/dsh-athena-client/client/shell/nav-icons
 */

/** Inputs shared by every navigation glyph. */
export interface NavIconProps {
  /** Rendered edge length in CSS pixels. */
  readonly size?: number
}

/**
 * Shared frame: 16-unit artwork scaled to `size`, inheriting the text color.
 *
 * The 1.15 stroke compensates for the 14/16 scale: a nominal 1 unit would land
 * under one device pixel at the sidebar's size and read as a faint hairline.
 */
function frame(size: number) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.15,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  }
}

export function IconLab({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <path d="M5.8 1.5h4.4M6.6 1.5v4.6l-4.4 6.6a1.1 1.1 0 0 0 .95 1.7h9.7a1.1 1.1 0 0 0 .95-1.7L9.4 6.1V1.5M4.8 8.9c2.2-1.6 4.2 1.5 6.4 0" />
    </svg>
  )
}

/** Scheduled tasks: a clock face. */
export function IconToday({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <circle cx="8" cy="8" r="6.1" />
      <path d="M8 4.4V8L10.4 9.6" />
    </svg>
  )
}

/** Conversation list. */
export function IconConversation({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <path d="M2.37091 11.2501C1.58745 9.89288 1.32067 8.29835 1.61969 6.76006C1.91872 5.22177 2.76342 3.8433 3.99826 2.87846C5.2331 1.91362 6.77494 1.42737 8.33988 1.50925C9.90482 1.59113 11.3875 2.23562 12.5149 3.32406C13.6425 4.41269 14.3387 5.87206 14.4754 7.4334C14.612 8.99474 14.18 10.5529 13.2587 11.8209C12.3375 13.0888 10.9891 13.9813 9.46194 14.3337C8.18691 14.628 6.85895 14.5294 5.64989 14.0605C5.1712 13.8748 4.76962 13.4932 4.26534 13.3967C3.67413 13.2835 2.95257 13.5598 2.03794 14.3337" />
    </svg>
  )
}

/** All work: a flat list. */
export function IconWorkList({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <path d="m1.5 3.7 1.1 1.1 2.1-2.3M6.8 3.8h7.5M6.8 8h7.5M6.8 12.2h5.4" />
      <circle cx="3" cy="8" r="1" />
      <circle cx="3" cy="12.2" r="1" />
    </svg>
  )
}

/** Activity: a pulse trace, which stays legible at one line weight. */
export function IconActivity({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <path d="M1.6 8.4H4.3L5.8 4.5L7.6 11.7L9.2 6.4L10.2 8.4H14.4" />
    </svg>
  )
}

/** Long-term goals: a target. */
export function IconGoals({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <circle cx="8" cy="8" r="6.1" />
      <circle cx="8" cy="8" r="2.4" />
    </svg>
  )
}

/** Library: a stacked archive. */
export function IconLibrary({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <path d="M2.6 2.6H13.4V5.2H2.6Z" />
      <path d="M3.6 5.2V13.4H12.4V5.2" />
      <path d="M6.6 8.2H9.4" />
    </svg>
  )
}

/** Memory: a four-point spark, drawn on the glyph's own center. */
export function IconMemory({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <path d="M8 1.9C8.6 6.4 8.9 6.7 13.4 8C8.9 9.3 8.6 9.6 8 14.1C7.4 9.6 7.1 9.3 2.6 8C7.1 6.7 7.4 6.4 8 1.9Z" />
    </svg>
  )
}

/** Settings: the platform's gear outline. */
export function IconSettings({ size = 14 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <circle cx="8" cy="8" r="1.75" />
      <path d="M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z" />
    </svg>
  )
}

/** New work: a plus. */
export function IconPlus({ size = 13 }: NavIconProps) {
  return (
    <svg {...frame(size)}>
      <path d="M8 2V14" />
      <path d="M2 8H14" />
    </svg>
  )
}
