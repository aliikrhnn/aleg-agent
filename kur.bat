@echo off
chcp 65001 >nul
title Aleg Printer Agent - Kurulum

echo.
echo ====================================
echo    ALEG PRINTER AGENT - KURULUM
echo ====================================
echo.

REM Node.js var mı?
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo HATA: Node.js yuklenmemis!
    echo.
    echo Lutfen once https://nodejs.org adresinden Node.js'i indirin ve yukleyin.
    echo Kurulumdan sonra bu pencereyi tekrar acin.
    echo.
    pause
    exit /b 1
)

echo Node.js versiyonu:
node --version
echo.

echo Bagimlilklar yukleniyor (bir kac dakika surebilir)...
echo.
call npm install

if %errorlevel% neq 0 (
    echo.
    echo HATA: npm install basarisiz oldu.
    pause
    exit /b 1
)

echo.
echo ====================================
echo    BAGIMLILKLAR YUKLENDI
echo ====================================
echo.
echo Simdi konfigurasyon wizardi aciliyor...
echo.
pause

call node setup.js

echo.
pause
