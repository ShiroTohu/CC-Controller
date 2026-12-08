# Requested changes

The [job workflow plan](job-workflow-plan.md) supersedes the earlier
turtle-specific job creation and viewport mode-switching requirements below.

## Restore item visibility across sessions

Remember when a user hides or shows an item. When they reopen the app, each
item should have the visibility it had at the end of the previous session:
hidden items stay hidden, and items shown again stay visible. This applies to
Explorer turtles and folders as well as items hidden in the viewport, including
mining overlays.

## Make mining jobs turtle-specific

- For now, limit mining to one job per turtle.
- Selecting a turtle makes the mining view and its controls available. A job
  created there belongs to the selected turtle, with no separate assignment step.
- Add a blue **Set deposit point** button to the mining toolbar. The point
  identifies the chest, barrel, or other container the turtle can put items
  into. The turtle pathfinds to the container to unload everything it mined.
  In the Mining menu, let the user enter or edit the container's **X, Y, and Z**
  coordinates directly, even if it hasn't been mapped yet.
- With a turtle selected, right-clicking a block opens a menu with a **Mine**
  option for that turtle. Choosing it starts mining immediately without a
  separate confirmation. The block is marked in red, matching the mining-job
  highlight, while it is pending removal.

Implementation defaults: if the turtle already has an unfinished mining job,
**Mine** reports that it is busy. With a deposit point set, the turtle unloads
when it needs inventory space and after finishing the job. If it cannot unload,
it pauses and reports why.

### Autonomous ore prospecting

Choose a Y level and an ore filter. The turtle navigates to that level, looks
for ores that match the filter, and mines what it finds without requiring each
target to be mapped and approved in advance. It can dig through ordinary rock
to reach matching ores. Start with one exact Y level and an editable search
radius of 8 blocks by default (16 maximum). The turtle takes an inspected-air
route to that level; host-rock digging is limited to the chosen Y.

## Switch viewport modes with a radial menu

Pressing **Ctrl+Tab** in the viewport opens a radial menu at the pointer for
switching between **Object**, **Mining**, **Build**, and **Pathfinding** modes.
A blue segment on the donut follows the pointer toward the surrounding labels;
left-click to switch to the highlighted mode or right-click to cancel. Near the
edges, the wheel shifts inward so it stays visible. The compact dropdown above
the left tool rail offers all four modes, including in browsers that reserve
**Ctrl+Tab** for switching tabs.

Keep the **Pathfinding** toolbar yellow and the **Mining** toolbar red. Use
green for the **Build** toolbar. Match cube, chunk, and placement previews
to the active workflow’s color.

In **Object Mode**, **Shift+A** opens a dropdown to add a Mining, Pathfinding,
or Build job. The Explorer’s **Add** button offers the same three job types
for the selected turtle and lists the new drafts immediately.

Add a **Show clouds** toggle in **World settings** for Minecraft-style
Overworld clouds in Time-of-day lighting and Skybox.

## Use the selected turtle’s terminal

Add **Logs** and **Terminal** tabs to the bottom panel. Terminal runs one
ComputerCraft shell command at a time on the selected idle turtle and shows
its output separately from device logs.

## Define an area for autonomous exploration

When **Pathfinding Mode** is active with a turtle selected, show the cube,
chunk, Fill, and exploration action buttons in one column in the yellow left
viewport toolbar. Omit Undo, Redo, and Delete shape buttons. Use the same
**Cube Select** and **Face Select** buttons as Mining Mode, beside the mode
dropdown. Put exact coordinates in a **Pathfinding** side panel beside Turtle
details and Turtle inventory. Show saved drafts and running or completed
Pathfinding jobs in the Explorer. The turtle explores only within the defined
area. It can cross outside that area to reach it or return home.

### Fill Mode

Add a **Fill Mode** tool to Pathfinding Mode for selecting an unmapped gap
surrounded by mapped blocks. The surrounding blocks can touch side by side or
diagonally. The selection targets the unmapped cells in the gap; cells already
observed as air are not unexplored.

## Plan and confirm builds in the viewport

In **Build Mode**, select block types from the selected turtle's inventory and
place them in the viewport. Planned blocks appear as holograms so they are
clearly distinct from existing terrain. A **Confirm** button, like the mining
chunk-cube confirmation, submits the build job. The selected turtle then
attempts to place the actual blocks in the world. If it runs out of building
materials, it pauses for supplies after building what it can.

Submitted build jobs appear in the Explorer, like mining jobs.
