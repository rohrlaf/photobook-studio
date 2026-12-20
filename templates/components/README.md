# Component Templates

Reusable component definitions for recurring patterns like chapter intros, photo+caption blocks, etc.

## Built-in Components

- `chapter-intro` — Title + description + hero image
- `photo-caption` — Image with caption below

## Custom Components

Component definitions follow the `ComponentDefinition` type from `@photobook/types`.

```json
{
  "id": "my-component",
  "name": "My Component",
  "description": "Description here",
  "category": "editorial",
  "frames": [...],
  "props": [...]
}
```
