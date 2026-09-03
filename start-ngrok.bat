@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo [FastCally] Запускаю сервер на http://localhost:3000 ...
start "FastCally server" cmd /k "npm start"

if not exist "%~dp0ngrok.exe" (
  echo [FastCally] ngrok.exe не найден в папке проекта.
  echo Установите его: https://ngrok.com/download или скопируйте ngrok.exe сюда.
  pause
  exit /b 1
)

ngrok.exe config check >nul 2>&1
if errorlevel 1 (
  echo.
  echo [FastCally] Для работы ngrok нужен authtoken.
  echo Откройте https://dashboard.ngrok.com/get-started/your-authtoken
  echo Скопируйте его и выполните:
  echo     ngrok.exe config add-authtoken ВАШ_ТОКЕН
  echo.
  pause
  exit /b 1
)

echo [FastCally] Открываю публичный туннель к http://localhost:3000 ...
echo [FastCally] URL появится в окне ngrok рядом с "Forwarding".
ngrok.exe http 3000