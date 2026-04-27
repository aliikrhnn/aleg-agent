' Aleg Printer Agent - Gizli başlatıcı
' Konsol penceresi gösterilmez, arka planda çalışır
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
WshShell.Run "cmd /c node agent.js > agent.log 2>&1", 0, False
Set WshShell = Nothing
