# Job workflow plan

The next version separates three tasks: creating a job, editing its geometry,
and assigning a turtle to do it. Object Mode remains the place for quick actions
with a selected turtle.

## 1. Enter editing modes by selecting job geometry

- Keep **Object Mode** available by default. Keep **Mining**, **Build**, and
  **Pathfinding** grayed out until a cube belonging to one of those jobs is
  selected. The selected cube makes its own editing mode available.
- Apply the same availability rules to the mode dropdown and the **Ctrl+Tab**
  wheel.
- Remove **Add Mining Job** from the viewport toolbar. Keep job creation in
  the Explorer’s **Add** menu and the **Shift+A** shortcut.

**Open:** How does a new job get its first cube when its edit mode is grayed
out? The create flow could place a starter cube or let the user place the first
cube from Object Mode. Also decide how mode selection should work when several
cubes from different jobs are selected.

## 2. Assign existing jobs from the turtle panel

- Replace **Run Program** in Turtle details with **Assign to**. With a turtle
  selected, let the user choose an existing Mine, Build, or Pathfinding job.
- Make Pathfinding jobs independent of any one turtle. List each job once in
  the Explorer, with its assigned turtles visible. Several turtles can be
  assigned to the same job.
- Preserve existing jobs and their geometry through the transition from
  turtle-scoped Pathfinding to shared jobs. Define how existing assignments
  carry over before changing the data model.

**Open:** Decide whether assignment also starts the job, how reassignment
works for a busy turtle, and how turtles sharing a Pathfinding job divide the
area and track progress.

## 3. Keep quick turtle actions in Object Mode

- When a turtle is selected, keep the existing move and pathfind actions and
  add simple **Build** and **Mine** actions.
- Let these actions target the selected turtle directly, without entering a
  job’s cube-editing mode.

**Open:** Decide which quick actions are single-block operations, whether they
need confirmation, and when a quick action should appear as a job in the
Explorer.

## 4. Represent the deposit point with a movable blue cube

- **Set deposit point** places a blue, one-block cube at the exact container
  coordinate in the viewport. This is a point marker, not a job region.
- The marker can be grabbed and moved to another block. It cannot be scaled,
  extruded, or otherwise reshaped. Moving it updates the same deposit point
  used by exact XYZ editing and unloading.

**Open:** Decide when moving the marker takes effect if the turtle is already
travelling to unload.
