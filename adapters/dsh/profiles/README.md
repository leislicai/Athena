# @deepseek-ai/dsh-athena-app

Athena's composition layer over the `dsh-web-app` bundle. The package ships only `cordis.patch.yml`. It sets Athena’s conversation identity in place of the Web coding persona, keeps the selected model available for questions about it and disables the DSH shell and page rows. The Athena client registers the single `root` slot itself.

- Kernel and service rows stay enabled: `modules`, `connection`, `api-remotes`, `session-controller`, `workspace-controller`, `settings-controller`, `ui-renderer`, `locale`, `shortcuts`, `webserver`, `web-runtime`.
- `ui-theme` and the DSH Settings shell remain disabled: the theme injects the DSH settings surface, and Athena supplies its own root and styles. The existing `ui-settings-models` contribution stays enabled; Athena's root hosts only that Models section through `settings.section`, so provider settings reuse DSH's existing settings and credentials services without restoring the DSH shell.
- The package inserts no plugin row. `@deepseek-ai/dsh-athena-client` is inserted once by its own bundle patch, and `@deepseek-ai/dsh-athena-app-api` by its own.

Load order matters: this bundle must be listed after `@deepseek-ai/dsh-web-app` in `dsh.profile.bundles`, so the rows it disables already exist when its layer applies.
