# Job workflow plan

The next version separates three tasks: creating a job, editing its geometry,
and assigning a turtle to do it. Object Mode remains the place for quick actions
with a selected turtle.

## 1. Create jobs from the radial menu and edit them by selecting geometry

- In the mode dropdown, keep **Object Mode** available by default. Selecting an
  existing job's cube enables its **Mining**, **Build**, or **Pathfinding**
  editing mode.
- In the **Ctrl+Tab** radial menu, choosing **Mining**, **Build**, or
  **Pathfinding** creates a new draft of that type, even without a cube selected.
  **Object** still switches to Object Mode. Left-click confirms the highlighted
  choice; right-click closes the menu without creating anything.
- Remove **Add Mining Job** from the viewport toolbar. Keep job creation in
  the Explorer’s **Add** menu and the **Shift+A** shortcut. Drafts from all
  three entry points appear in the Explorer immediately.

**Open:** Decide whether creating a draft places a starter cube or prompts the
user to place its first cube. Also decide how the mode dropdown should work
when several cubes from different jobs are selected.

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
