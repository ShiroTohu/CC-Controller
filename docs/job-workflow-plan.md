# Job workflow plan

The job workflow separates three tasks: creating a job, editing its geometry,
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

New drafts open an empty editor so the user can add the first cube or hologram.
In Object Mode the most recently selected job cube determines which editing
mode the dropdown enables. The Explorer can also reopen an empty draft.

## 2. Assign existing jobs from the turtle panel

- Replace **Run Program** in Turtle details with **Assign to**. With a turtle
  selected, let the user choose an existing Mine, Build, or Pathfinding job.
- Make Pathfinding jobs independent of any one turtle. Each job is a top-level
  item in the Explorer tree with its assigned turtles shown on the row.
  Several turtles can be assigned to the same job.
- Existing saved Pathfinding regions become shared jobs assigned to their
  original turtles. Local legacy drafts stay available in the Explorer or can
  be copied into the shared editor.
- **Assign** saves the assignment without starting work. Mine and Build
  require explicit confirmation; submitted jobs stay with the original turtle.
  Use the Pathfinding toolbar to start or pause a shared job.
- Right-click a turtle or job in the Explorer to rename it without changing
  its assignments or progress.
- A shared Pathfinding job can have several assigned turtles, with one
  actively exploring at a time. When another turtle takes over, it uses the
  same region and the map observations it can access. A busy turtle must
  become idle before changing its assignment.

## 3. Keep quick turtle actions in Object Mode

- When a turtle is selected, keep the existing move and pathfind actions and
  add simple **Build** and **Mine** actions.
- Let these actions target the selected turtle directly, without entering a
  job’s cube-editing mode.

Select one turtle to show **Mine** and **Build** beside its viewport controls.
Choose **Mine** and click a mapped block to submit work on it. Choose **Build**
and click a block face to see the turtle's supported inventory materials
for the adjacent cell. Selecting a material submits the Build. Press **Esc**
or right-click to cancel a pending target pick. You can also right-click a
mapped block without a tool armed to open the same quick actions. Both actions
appear in the Explorer as regular jobs.

## 4. Represent the deposit point with a movable blue cube

- **Set deposit point** places a blue, one-block cube at the exact container
  coordinate in the viewport. This is a point marker, not a job region.
- The marker can be grabbed and moved to another block. It cannot be scaled,
  extruded, or otherwise reshaped. Moving it updates the same deposit point
  used by exact XYZ editing and unloading.

Select the blue cube and press **G** or choose **Move**. Lock an axis with
**X**, **Y**, or **Z**, left-click to apply the move, or press **Esc** or
right-click to cancel.

Moving the marker or editing XYZ sets the deposit for new jobs. A running job
continues to use its assigned container, even if it is already travelling to
unload. To change a job's deposit, pause it, let its outstanding action settle,
use **Apply deposit coordinates above to this paused job**, and resume it.
