' Starts the LANFlix tray icon without a console window (used by the login autostart).
' It only attaches to the running server/service - it never starts a second server.
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "node """ & dir & "\tray.cjs"" --attach", 0, False
