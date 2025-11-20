-- ComputerCraft Controller Installer
-- This script downloads all required files from the controller server

local BASE_URL = "http://localhost:8000"

-- Helper function to ensure directory exists
local function ensureDir(path)
    local parts = {}
    for part in string.gmatch(path, "[^/]+") do
        table.insert(parts, part)
    end
    
    -- Remove the filename (last part)
    table.remove(parts)
    
    -- Create each directory in the path
    local currentPath = ""
    for _, part in ipairs(parts) do
        if currentPath == "" then
            currentPath = part
        else
            currentPath = currentPath .. "/" .. part
        end
        
        if not fs.exists(currentPath) then
            fs.makeDir(currentPath)
            print("Created directory: " .. currentPath)
        end
    end
end

-- Helper function to download a file
local function downloadFile(url, path)
    local response = http.get(url)
    if not response then
        return false, "Failed to download"
    end
    
    local content = response.readAll()
    response.close()
    
    -- Ensure parent directories exist
    if string.find(path, "/") then
        ensureDir(path)
    end
    
    -- Write the file
    local file = fs.open(path, "w")
    if not file then
        return false, "Failed to open file for writing"
    end
    
    file.write(content)
    file.close()
    
    return true
end

-- Main installation process
print("ComputerCraft Controller Installer")
print("===================================")
print("")

-- Fetch the manifest
print("Fetching manifest...")
local manifestUrl = BASE_URL .. "/manifest"
local response = http.get(manifestUrl)

if not response then
    print("ERROR: Could not connect to server at " .. BASE_URL)
    print("Please ensure the controller server is running.")
    return
end

local manifestJson = response.readAll()
response.close()

local manifest = textutils.unserializeJSON(manifestJson)

if not manifest or not manifest.files then
    print("ERROR: Invalid manifest received")
    return
end

local fileCount = #manifest.files
print("Found " .. fileCount .. " file(s) to install")
print("")

-- Download each file
local successCount = 0
local failCount = 0

for i, fileInfo in ipairs(manifest.files) do
    local path = fileInfo.path
    local url = BASE_URL .. fileInfo.url
    
    print("[" .. i .. "/" .. fileCount .. "] Downloading: " .. path)
    
    local success, err = downloadFile(url, path)
    if success then
        successCount = successCount + 1
    else
        failCount = failCount + 1
        print("  ERROR: " .. err)
    end
end

print("")
print("===================================")
print("Installation complete!")
print("Success: " .. successCount .. " file(s)")
if failCount > 0 then
    print("Failed: " .. failCount .. " file(s)")
end
print("")

if successCount > 0 then
    print("Files have been installed successfully.")
    print("You can now run your programs!")
else
    print("No files were installed. Please check the errors above.")
end