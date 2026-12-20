# Layout Templates

This directory contains layout template definitions that can be used by the photobook layout engine.

Templates are defined in code within `@photobook/core` but can be overridden or extended with custom templates here.

## Built-in Templates

See `photobook templates` CLI command or `PLAN.md` for the full list.

## Custom Templates

Create a JSON file in this directory to define a custom template:

```json
{
  "id": "my-custom-grid",
  "name": "My Custom Grid",
  "description": "A custom 2×3 grid with specific spacing",
  "category": "grid",
  "photoCount": 6,
  "frames": [
    { "type": "image", "x": 0.05, "y": 0.05, "width": 0.43, "height": 0.28 },
    { "type": "image", "x": 0.52, "y": 0.05, "width": 0.43, "height": 0.28 },
    { "type": "image", "x": 0.05, "y": 0.36, "width": 0.43, "height": 0.28 },
    { "type": "image", "x": 0.52, "y": 0.36, "width": 0.43, "height": 0.28 },
    { "type": "image", "x": 0.05, "y": 0.67, "width": 0.43, "height": 0.28 },
    { "type": "image", "x": 0.52, "y": 0.67, "width": 0.43, "height": 0.28 }
  ],
  "margin": 28.35,
  "spacing": 14.17
}
```

## Component Templates

See `templates/components/` for reusable component definitions.
