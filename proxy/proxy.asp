<%@ Language="VBScript" CodePage=65001 %>
<%
' proxy.asp - alternativa al Cloudflare Worker, per un server IIS raggiungibile in HTTPS.
' Consente SOLO player_api.php, get.php e xmltv.php verso il server scritto qui sotto.
' Nell'app, campo "Proxy": https://tuodominio.it/percorso/proxy.asp

TARGET_BASE = "http://SERVER:PORTA"                 ' server Xtream (senza / finale)
ALLOWED_ORIGIN = "https://uptekspa.github.io"        ' origine dell'app

Response.CodePage = 65001
Response.Charset = "utf-8"
Response.AddHeader "Cache-Control", "no-store"
If Request.ServerVariables("HTTP_ORIGIN") = ALLOWED_ORIGIN Then
    Response.AddHeader "Access-Control-Allow-Origin", ALLOWED_ORIGIN
    Response.AddHeader "Vary", "Origin"
End If

percorso = Request.QueryString("p")
file = LCase(Split(percorso & "?", "?")(0))

If file <> "player_api.php" And file <> "get.php" And file <> "xmltv.php" Then
    Response.ContentType = "application/json"
    Response.Status = "403 Forbidden"
    Response.Write "{""error"":""percorso non consentito""}"
    Response.End
End If

On Error Resume Next
Set http = Server.CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 5000, 5000, 15000, 60000
http.Open "GET", TARGET_BASE & "/" & percorso, False
http.setRequestHeader "User-Agent", "VLC/3.0.20 LibVLC/3.0.20"
http.Send
If Err.Number <> 0 Then
    msg = Replace(Replace(Err.Description, """", "'"), vbCrLf, " ")
    Response.ContentType = "application/json"
    Response.Status = "502 Bad Gateway"
    Response.Write "{""error"":""connessione al provider fallita: " & msg & """}"
    Response.End
End If
On Error GoTo 0

ct = http.getResponseHeader("Content-Type")
If ct = "" Then ct = "application/json"
Response.ContentType = ct
Response.Status = http.Status & " " & http.StatusText
Response.Write http.responseText
Set http = Nothing
%>
