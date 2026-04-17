# CC-Controller

> [!IMPORTANT]  
> **AI-Disclaimer: Majority of this project was created using Claude Sonnet 4.5 with small amount of manual coding done by me.**

<img width="1613" height="819" alt="render" src="https://github.com/user-attachments/assets/35adb783-fd7e-42b1-b147-75f2b7ff39ec" />

**CC-Controller** is a frontend that allows for users to control a [turtle](https://tweaked.cc/module/turtle.html) from the [CC:Tweaked](https://tweaked.cc/) mod. It provides the user a view of the minecraft world from their browser and allows them to interact with it.

The model of the world is built on the information gained by the turtle/s. This includes the blocks found infront, above, and below it. It supports multiple turtles concurrently.

## Repository Structure
The repository is split up into three parts:
| Folder    | Description                                                                         |
|-----------|-------------------------------------------------------------------------------------|
| Frontend  | The frontend client used to display the world and provide functionality to the user |
| Backend   | The API that allows communication between the turtles and the database.             |
| Computers | The folder that is uploaded to the turtle                                           |
