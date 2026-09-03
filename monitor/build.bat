@echo off
pip install -r requirements.txt
pyinstaller --onefile --windowed --name="FastCally Monitor" monitor.py
pause