#!/bin/sh
# Run before each push so browsers load the newest styles.css and app.js
V=$(date +%s)
sed -i "s#href=\"styles.css[^\"]*\"#href=\"styles.css?v=$V\"#; s#src=\"app.js[^\"]*\"#src=\"app.js?v=$V\"#" index.html
