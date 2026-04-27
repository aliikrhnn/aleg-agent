@echo off
chcp 65001 >nul
title Aleg Agent - Otomatik Baslatma Kurulumu

echo.
echo ====================================
echo  ALEG AGENT - OTOMATIK BASLATMA
echo ====================================
echo.
echo Bu script Windows her acildiginda agent'i
echo GIZLI olarak (pencere acmadan) baslatir.
echo.
echo Agent log'larini gormek icin:
echo   agent.log dosyasini not defteri ile ac
echo.
pause

set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "SCRIPT=%~dp0baslat-gizli.vbs"
set "SHORTCUT=%STARTUP%\AlegPrinterAgent.lnk"

REM Varsa once eski kisayolu sil (baslat.bat'a isaret edenler)
if exist "%SHORTCUT%" (
    del "%SHORTCUT%"
)

echo.
echo Gizli baslatma kisayoli olusturuluyor:
echo   Konum: %STARTUP%
echo   Hedef: %SCRIPT%
echo.

powershell -Command "$ws=New-Object -ComObject WScript.Shell; $s=$ws.CreateShortcut('%SHORTCUT%'); $s.TargetPath='wscript.exe'; $s.Arguments='\"%SCRIPT%\"'; $s.WorkingDirectory='%~dp0'; $s.Save()"

if %errorlevel% equ 0 (
    echo.
    echo ====================================
    echo  KURULUM TAMAM
    echo ====================================
    echo.
    echo Test icin: Windows'u yeniden baslat
    echo Agent otomatik olarak gizli calisacak.
    echo.
    echo Durumu gormek icin:
    echo   - Gorev Yoneticisi ^> Ayrintilar ^> node.exe var mi?
    echo   - agent.log dosyasini incele
    echo.
    echo Kaldirmak icin:
    echo   %STARTUP%
    echo   klasorundeki AlegPrinterAgent kisayolunu silin.
) else (
    echo.
    echo HATA: Kisayol olusturulamadi.
)

echo.
pause
