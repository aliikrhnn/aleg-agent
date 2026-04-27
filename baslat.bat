@echo off
chcp 65001 >nul
title Aleg Printer Agent

:start
call node agent.js

echo.
echo ====================================
echo   Agent durdu - 5 saniye icinde yeniden baslatilacak
echo   (Durdurmak icin bu pencereyi kapatin)
echo ====================================
echo.
timeout /t 5 /nobreak >nul
goto start
