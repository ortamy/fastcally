import threading
import os
import tkinter as tk
from tkinter import ttk
from datetime import datetime
import socketio

SERVER_URL = os.environ.get("FASTCALLY_URL", "http://localhost:3000/")
MONITOR_TOKEN = os.environ.get("MONITOR_TOKEN", "")

class Monitor:
    def __init__(self, root):
        self.root = root
        self.root.title("FastCally Monitor")
        self.root.geometry("520x380")
        self.root.configure(bg="#202124")
        self.sessions = []
        style = ttk.Style(); style.theme_use("clam")
        style.configure("Treeview", background="#292b30", foreground="white", fieldbackground="#292b30", rowheight=30)
        style.configure("Treeview.Heading", background="#667eea", foreground="white")
        self.status = tk.Label(root, text="● Отключено", fg="#ff6b6b", bg="#202124", font=("Arial", 12)); self.status.pack(pady=10)
        self.tree = ttk.Treeview(root, columns=("code", "participants", "time"), show="headings")
        for col, text, width in (("code", "ID", 130), ("participants", "Участники", 130), ("time", "Время", 220)):
            self.tree.heading(col, text=text); self.tree.column(col, width=width, anchor="center")
        self.tree.pack(fill="both", expand=True, padx=12)
        self.count = tk.Label(root, text="Активных сессий: 0", fg="white", bg="#202124"); self.count.pack(pady=8)
        tk.Button(root, text="Обновить", command=self.connect, bg="#667eea", fg="white", relief="flat", padx=20, pady=7).pack(pady=(0, 12))
        self.sio = socketio.Client(reconnection=True, reconnection_attempts=0)
        self.sio.on("connect", self.connected, namespace="/monitor"); self.sio.on("disconnect", self.disconnected, namespace="/monitor"); self.sio.on("sessions-updated", self.updated, namespace="/monitor")
        self.connect()

    def connect(self): threading.Thread(target=self._connect, daemon=True).start()
    def _connect(self):
        try:
            if not MONITOR_TOKEN: raise ValueError("MONITOR_TOKEN is required")
            if not self.sio.connected: self.sio.connect(SERVER_URL, auth={"token": MONITOR_TOKEN}, namespaces=["/monitor"], transports=["websocket", "polling"])
        except Exception: self.root.after(0, self.disconnected)
    def connected(self): self.root.after(0, lambda: self.status.config(text="● Подключено", fg="#52d273"))
    def disconnected(self): self.root.after(0, lambda: self.status.config(text="● Отключено", fg="#ff6b6b"))
    def updated(self, sessions): self.root.after(0, lambda: self.render(sessions))
    def render(self, sessions):
        for item in self.tree.get_children(): self.tree.delete(item)
        for session in sessions:
            created = datetime.fromisoformat(session["createdAt"].replace("Z", "+00:00")).strftime("%H:%M:%S")
            self.tree.insert("", "end", values=(session["id"], session["participants"], created))
        self.count.config(text=f"Активных сессий: {len(sessions)}")

if __name__ == "__main__":
    root = tk.Tk(); Monitor(root); root.mainloop()