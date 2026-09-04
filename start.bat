@echo off
chcp 65001 >nul
title FastCally - Cloudflare Tunnel

echo ========================================
echo   FastCally - Cloudflare Tunnel
echo   (прямой HTTPS + авто-сокращение)
echo ========================================
echo.

:: Очистка старого лога
if exist cloudflared.log del cloudflared.log

:: Запуск сервера
echo [1/4] Запуск сервера...
start "FastCally Server" cmd /k "cd /d %~dp0 && npm start"
timeout /t 3 /nobreak >nul

:: Запуск cloudflared с записью лога
echo [2/4] Запуск туннеля...
start "Cloudflare Tunnel" cmd /c "cd /d %~dp0 && cloudflared.exe tunnel --url http://127.0.0.1:3000 --protocol http2 2>cloudflared.log"

:: Ожидание появления ссылки в логе
echo [3/4] Ожидание генерации ссылки...
set URL=

:wait_loop
timeout /t 1 /nobreak >nul

:: Ищем ссылку в логе через PowerShell
for /f "delims=" %%a in ('powershell -Command "if (Test-Path 'cloudflared.log') { $content = Get-Content 'cloudflared.log' -Raw -ErrorAction SilentlyContinue; if ($content -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $matches[0] } }"') do set URL=%%a

if "%URL%"=="" (
    :: Проверяем, не упал ли процесс
    tasklist | findstr /i cloudflared >nul
    if errorlevel 1 (
        echo.
        echo [ОШИБКА] cloudflared неожиданно закрылся!
        type cloudflared.log
        pause
        exit /b
    )
    goto wait_loop
)

echo.
echo [OK] Ссылка получена:
echo %URL%
echo.

:: Сокращение через clck.ru
echo [4/4] Сокращаю через clck.ru...
set SHORT_URL=

for /f "delims=" %%b in ('powershell -Command "try { $r = (Invoke-WebRequest -Uri 'https://clck.ru/--?url=%URL%' -UseBasicParsing -TimeoutSec 15).Content.Trim(); if ($r -match '^https?://clck\.ru') { $r } else { 'INVALID' } } catch { 'INVALID' }"') do (
    if not "%%b"=="INVALID" if not "%%b"=="" set SHORT_URL=%%b
)

echo.
if defined SHORT_URL (
    echo ========================================
    echo.
    echo   ✓ КОРОТКАЯ ССЫЛКА (прямой вход):
    echo.
    echo   %SHORT_URL%
    echo.
    echo ========================================
    echo.
    echo   Оригинал: %URL%
) else (
    echo ========================================
    echo.
    echo   [!] clck.ru недоступен.
    echo   Используйте полную ссылку:
    echo.
    echo   %URL%
    echo.
    echo ========================================
)

echo.
echo Отправьте ссылку близкому.
echo Она откроется НАПРЯМУЮ без прокладок!
echo.
echo Не закрывайте окна сервера и туннеля!
echo.
pause