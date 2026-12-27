@echo off
rem Register shuaihu:// protocol (2026-12-27 fix: strip trailing backslash so quote is not escaped, set CurrentDirectory)
chcp 936 >nul
set "VBS=%USERPROFILE%\shuaihu-float.vbs"
set "EXE=%~dp0node_modules\electron\dist\electron.exe"
set "DIR=%~dp0"
set "DIR=%DIR:~0,-1%"
>  "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%VBS%" echo sh.CurrentDirectory = "%DIR%"
>> "%VBS%" echo sh.Run """%EXE%"" ""%DIR%""", 1, False
reg add "HKCU\Software\Classes\shuaihu" /ve /t REG_SZ /d "URL:SHUAIHU Floating Panel" /f >nul
reg add "HKCU\Software\Classes\shuaihu" /v "URL Protocol" /t REG_SZ /d "" /f >nul
reg add "HKCU\Software\Classes\shuaihu\shell\open\command" /ve /t REG_SZ /d "C:\Windows\System32\wscript.exe %VBS% %%1" /f >nul
echo shuaihu:// protocol registered OK.
echo Panel path: %DIR%
pause
