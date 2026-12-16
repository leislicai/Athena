declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

declare module '*.css'

/** Compiled stylesheet text, injected by the plugin's own style tag. */
declare module '*.css?inline' {
  const source: string
  export default source
}
