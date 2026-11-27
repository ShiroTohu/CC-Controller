# 3D models

- `turtle.glb`: the turtle model, intended for displaying turtles in the 3D world map.

`Turtle.tsx` loads this model, normalizes it to fit a block, and updates position
and rotation from the live world stream. A separate forward marker indicates the
reported cardinal facing.
