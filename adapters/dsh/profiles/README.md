# @deepseek-ai/dsh-athena-app

Athena's composition layer over the `dsh-web-app` bundle. The package ships only `cordis.patch.yml`. It sets Athena’s conversation identity in place of the Web coding persona, keeps the selected model available for questions about it and disables the DSH shell and page rows. The Athena client registers the single `root` slot itself.

- Kernel and service rows stay enabled: `modules`, `connection`, `api-remotes`, `session-controller`, `workspace-controller`, `settings-controller`, `ui-renderer`, `locale`, `shortcuts`, `webserver`, `web-runtime`.
- `ui-theme` and the DSH Settings shell remain disabled: the theme injects the DSH settings surface, and Athena supplies its own root and styles. The existing `ui-settings-models` contribution stays enabled; Athena's root hosts only that Models section through `settings.section`, so provider settings reuse DSH's existing settings and credentials services without restoring the DSH shell.
- The four speech rows mirror DSH's `voice-input-bundle/cordis.patch.yml`. Both desktop and Web resolve them through the CLI's bundled dependencies. The optional DSH client owns microphone capture, model readiness and the speech Remote. Athena reads its `conversation.input.activity` actions and supplies its own settings and composer controls. Keep the original DSH conversation shell disabled and avoid adding the voice bundle a second time.
- `@deepseek-ai/dsh-athena-client` and `@deepseek-ai/dsh-athena-app-api` each insert their own row once.

Load order matters: this bundle must be listed after `@deepseek-ai/dsh-web-app` in `dsh.profile.bundles`, so the rows it disables already exist when its layer applies.
