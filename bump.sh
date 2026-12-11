#!/bin/sh
# Run before each push. Gives styles.css/app.js a new ?v= so browsers fetch them fresh,
# and writes version.json so pages already open (or saved home-screen copies) reload themselves.
V=$(date +%s)
sed -i "s#href=\"styles.css[^\"]*\"#href=\"styles.css?v=$V\"#; s#src=\"app.js[^\"]*\"#src=\"app.js?v=$V\"#; s#<meta name=\"build\" content=\"[^\"]*\">#<meta name=\"build\" content=\"$V\">#" index.html
printf '{"v":"%s"}\n' "$V" > version.json
